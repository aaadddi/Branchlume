import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { BREAK_RISK_PROMPT_VERSION, computeRiskAreas, riskSubjectKey, type RiskArea } from "@/lib/break-risk";
import { enqueueBreakRisk, breakRiskJobId, insightJobState } from "@/lib/queue";
import { checkAllowance } from "@/lib/entitlements";

/**
 * What a branch might break.
 *
 * The bands and their signals are computed and returned on every request,
 * regardless of plan — they are the substance, and a reader who cannot generate
 * an explanation should still see that a migration is unsafe. Only the sentence
 * is generated.
 */

type RiskResponse = {
  areas: RiskArea[];
  clean: boolean;
  explanations:
    | { status: "ready"; model: string; generatedAt: string; insightId: string }
    | { status: "pending" }
    | { status: "failed" }
    | { status: "none"; canGenerate: boolean; reason?: "plan" | "quota" | "ai_disabled" };
};

export async function GET(request: NextRequest, ctx: RouteContext<"/api/repos/[id]/risk">) {
  const { id: repoId } = await ctx.params;
  const branch = request.nextUrl.searchParams.get("branch");

  const repo = await prisma.repo.findUnique({
    where: { id: repoId },
    select: { id: true, isPrivate: true, aiEnabled: true },
  });
  if (!repo) return NextResponse.json({ error: "not found" }, { status: 404 });

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!branch) return NextResponse.json({ error: "branch is required" }, { status: 400 });

  let areas: RiskArea[];
  try {
    areas = await computeRiskAreas(repoId, branch);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 422 });
  }

  if (areas.length === 0) {
    return NextResponse.json({
      areas: [],
      clean: true,
      explanations: { status: "none", canGenerate: false },
    } satisfies RiskResponse);
  }

  const insight = await prisma.insight.findUnique({
    where: {
      repoId_subjectType_subjectKey_kind_promptVersion: {
        repoId,
        subjectType: "branch_risk",
        subjectKey: riskSubjectKey(branch, areas),
        kind: "break_risk",
        promptVersion: BREAK_RISK_PROMPT_VERSION,
      },
    },
    select: { id: true, body: true, model: true, createdAt: true },
  });

  if (insight) {
    // Explanations are merged onto the COMPUTED areas rather than read from the
    // stored body wholesale. The bands must always come from the rules, even
    // when a cached generation is doing the talking.
    const stored = (insight.body as { areas?: Array<{ area: string; explanation: string }> }).areas ?? [];
    const byName = new Map(stored.map((a) => [a.area, a.explanation]));
    return NextResponse.json({
      areas: areas.map((a) => ({ ...a, explanation: byName.get(a.area) ?? null })),
      clean: false,
      explanations: {
        status: "ready",
        model: insight.model,
        generatedAt: insight.createdAt.toISOString(),
        insightId: insight.id,
      },
    } satisfies RiskResponse);
  }

  const jobState = await insightJobState(breakRiskJobId(repoId, branch));
  if (jobState) return NextResponse.json({ areas, clean: false, explanations: { status: jobState } } satisfies RiskResponse);

  if (!repo.aiEnabled) {
    return NextResponse.json({
      areas,
      clean: false,
      explanations: { status: "none", canGenerate: false, reason: "ai_disabled" },
    } satisfies RiskResponse);
  }

  const allowance = userId ? await checkAllowance(userId, "break_risk") : null;
  return NextResponse.json({
    areas,
    clean: false,
    explanations: {
      status: "none",
      canGenerate: Boolean(userId) && (allowance?.allowed ?? false),
      ...(allowance && !allowance.allowed ? { reason: allowance.reason } : {}),
    },
  } satisfies RiskResponse);
}

export async function POST(request: NextRequest, ctx: RouteContext<"/api/repos/[id]/risk">) {
  const { id: repoId } = await ctx.params;
  const branch = request.nextUrl.searchParams.get("branch");

  const repo = await prisma.repo.findUnique({
    where: { id: repoId },
    select: { id: true, isPrivate: true, aiEnabled: true },
  });
  if (!repo) return NextResponse.json({ error: "not found" }, { status: 404 });

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (!branch) return NextResponse.json({ error: "branch is required" }, { status: 400 });
  if (!repo.aiEnabled) return NextResponse.json({ error: "AI is not enabled for this repo" }, { status: 403 });

  const allowance = await checkAllowance(userId, "break_risk");
  if (!allowance.allowed) {
    return NextResponse.json(
      {
        error:
          allowance.reason === "plan"
            ? "Risk explanations are a Pro feature"
            : `Monthly limit reached (${allowance.used}/${allowance.limit})`,
      },
      { status: 402 }
    );
  }

  await enqueueBreakRisk(repoId, branch, userId);
  return NextResponse.json({ status: "pending" });
}
