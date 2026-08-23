import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import {
  BRANCH_COMPARE_PROMPT_VERSION,
  compareSubjectKey,
  getBranchCompareFacts,
  type BranchCompareBody,
  type BranchCompareFacts,
} from "@/lib/branch-compare";
import { enqueueBranchCompare, branchCompareJobId, insightJobState } from "@/lib/queue";
import { checkAllowance } from "@/lib/entitlements";

/**
 * How a branch differs from its base.
 *
 * The facts — ahead/behind, changed files, and what both sides have touched —
 * are computed and returned on every request regardless of plan. Only the
 * themed grouping is generated, so a free user still gets the part that decides
 * whether a merge is safe.
 */

type CompareResponse = {
  facts: BranchCompareFacts;
  themes:
    | { status: "ready"; body: BranchCompareBody; model: string; generatedAt: string; insightId: string }
    | { status: "pending" }
    | { status: "failed" }
    | { status: "none"; canGenerate: boolean; reason?: "plan" | "quota" | "ai_disabled" };
};

async function loadContext(repoId: string, branch: string | null) {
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
  if (!branch) return { error: NextResponse.json({ error: "branch is required" }, { status: 400 }) } as const;

  return { repo, userId, branch } as const;
}

export async function GET(request: NextRequest, ctx: RouteContext<"/api/repos/[id]/compare">) {
  const { id: repoId } = await ctx.params;
  const found = await loadContext(repoId, request.nextUrl.searchParams.get("branch"));
  if ("error" in found) return found.error;
  const { repo, userId, branch } = found;

  let facts: BranchCompareFacts;
  try {
    facts = await getBranchCompareFacts(repoId, branch);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 422 });
  }

  const insight = await prisma.insight.findUnique({
    where: {
      repoId_subjectType_subjectKey_kind_promptVersion: {
        repoId,
        subjectType: "compare",
        subjectKey: compareSubjectKey(branch, facts),
        kind: "compare",
        promptVersion: BRANCH_COMPARE_PROMPT_VERSION,
      },
    },
    select: { id: true, body: true, model: true, createdAt: true },
  });

  if (insight) {
    return NextResponse.json({
      facts,
      themes: {
        status: "ready",
        body: insight.body as BranchCompareBody,
        model: insight.model,
        generatedAt: insight.createdAt.toISOString(),
        insightId: insight.id,
      },
    } satisfies CompareResponse);
  }

  const jobState = await insightJobState(branchCompareJobId(repoId, branch));
  if (jobState) return NextResponse.json({ facts, themes: { status: jobState } } satisfies CompareResponse);

  if (!repo.aiEnabled) {
    return NextResponse.json({
      facts,
      themes: { status: "none", canGenerate: false, reason: "ai_disabled" },
    } satisfies CompareResponse);
  }

  const allowance = userId ? await checkAllowance(userId, "compare") : null;
  return NextResponse.json({
    facts,
    themes: {
      status: "none",
      canGenerate:
        Boolean(userId) && (allowance?.allowed ?? false) && !facts.alreadyMerged && facts.branchFiles.length > 0,
      ...(allowance && !allowance.allowed ? { reason: allowance.reason } : {}),
    },
  } satisfies CompareResponse);
}

export async function POST(request: NextRequest, ctx: RouteContext<"/api/repos/[id]/compare">) {
  const { id: repoId } = await ctx.params;
  const found = await loadContext(repoId, request.nextUrl.searchParams.get("branch"));
  if ("error" in found) return found.error;
  const { repo, userId, branch } = found;

  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (!repo.aiEnabled) return NextResponse.json({ error: "AI is not enabled for this repo" }, { status: 403 });

  const allowance = await checkAllowance(userId, "compare");
  if (!allowance.allowed) {
    return NextResponse.json(
      {
        error:
          allowance.reason === "plan"
            ? "Branch comparisons aren't included on your plan"
            : `Monthly limit reached (${allowance.used}/${allowance.limit})`,
      },
      { status: 402 }
    );
  }

  await enqueueBranchCompare(repoId, branch, userId);
  return NextResponse.json({ status: "pending" });
}
