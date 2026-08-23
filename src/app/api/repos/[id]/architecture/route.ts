import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import {
  ARCHITECTURE_PROMPT_VERSION,
  detectMilestones,
  type ArchitectureBody,
  type Milestone,
} from "@/lib/architecture";
import { enqueueArchitecture, architectureJobId, insightJobState } from "@/lib/queue";
import { checkAllowance } from "@/lib/entitlements";
import { hashInput } from "@/lib/insights";

/**
 * How this repository's shape changed over time.
 *
 * The milestones are returned on every request regardless of plan — they are
 * counted from the repo's own history, cost nothing, and are the checkable half
 * of the feature. Only the era grouping is generated.
 */

type ArchResponse = {
  milestones: Milestone[];
  eras:
    | { status: "ready"; body: ArchitectureBody; model: string; generatedAt: string; insightId: string }
    | { status: "pending" }
    | { status: "failed" }
    | { status: "none"; canGenerate: boolean; reason?: "plan" | "quota" | "ai_disabled" | "insufficient" };
};

/** Mirrors the generator's own key — see architecture.ts. */
const subjectKeyFor = (milestones: Milestone[]) =>
  hashInput(milestones.map((m) => `${m.at.slice(0, 10)}  ${m.what}  (${m.path}, ${m.sha.slice(0, 7)})`).join("\n"));

const MIN_MILESTONES = 4;

async function loadContext(repoId: string) {
  const repo = await prisma.repo.findUnique({
    where: { id: repoId },
    select: { id: true, isPrivate: true, aiEnabled: true },
  });
  if (!repo) return { error: NextResponse.json({ error: "not found" }, { status: 404 }) } as const;

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) {
    return { error: NextResponse.json({ error: "not found" }, { status: 404 }) } as const;
  }
  return { repo, userId } as const;
}

export async function GET(_request: NextRequest, ctx: RouteContext<"/api/repos/[id]/architecture">) {
  const { id: repoId } = await ctx.params;
  const found = await loadContext(repoId);
  if ("error" in found) return found.error;
  const { repo, userId } = found;

  const milestones = await detectMilestones(repoId);

  const insight =
    milestones.length >= MIN_MILESTONES
      ? await prisma.insight.findUnique({
          where: {
            repoId_subjectType_subjectKey_kind_promptVersion: {
              repoId,
              subjectType: "repo",
              subjectKey: subjectKeyFor(milestones),
              kind: "architecture",
              promptVersion: ARCHITECTURE_PROMPT_VERSION,
            },
          },
          select: { id: true, body: true, model: true, createdAt: true },
        })
      : null;

  if (insight) {
    return NextResponse.json({
      milestones,
      eras: {
        status: "ready",
        body: insight.body as ArchitectureBody,
        model: insight.model,
        generatedAt: insight.createdAt.toISOString(),
        insightId: insight.id,
      },
    } satisfies ArchResponse);
  }

  const jobState = await insightJobState(architectureJobId(repoId));
  if (jobState) return NextResponse.json({ milestones, eras: { status: jobState } } satisfies ArchResponse);

  if (milestones.length < MIN_MILESTONES) {
    return NextResponse.json({
      milestones,
      eras: { status: "none", canGenerate: false, reason: "insufficient" },
    } satisfies ArchResponse);
  }
  if (!repo.aiEnabled) {
    return NextResponse.json({
      milestones,
      eras: { status: "none", canGenerate: false, reason: "ai_disabled" },
    } satisfies ArchResponse);
  }

  const allowance = userId ? await checkAllowance(userId, "architecture") : null;
  return NextResponse.json({
    milestones,
    eras: {
      status: "none",
      canGenerate: Boolean(userId) && (allowance?.allowed ?? false),
      ...(allowance && !allowance.allowed ? { reason: allowance.reason } : {}),
    },
  } satisfies ArchResponse);
}

export async function POST(_request: NextRequest, ctx: RouteContext<"/api/repos/[id]/architecture">) {
  const { id: repoId } = await ctx.params;
  const found = await loadContext(repoId);
  if ("error" in found) return found.error;
  const { repo, userId } = found;

  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (!repo.aiEnabled) return NextResponse.json({ error: "AI is not enabled for this repo" }, { status: 403 });

  const allowance = await checkAllowance(userId, "architecture");
  if (!allowance.allowed) {
    return NextResponse.json(
      {
        error:
          allowance.reason === "plan"
            ? "Architecture evolution is a Pro feature"
            : `Monthly limit reached (${allowance.used}/${allowance.limit})`,
      },
      { status: 402 }
    );
  }

  await enqueueArchitecture(repoId, userId);
  return NextResponse.json({ status: "pending" });
}
