import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { BRANCH_STORY_PROMPT_VERSION, branchStorySubjectKey, type BranchStoryBody } from "@/lib/branch-story";
import { enqueueBranchStory, branchStoryJobId, insightJobState } from "@/lib/queue";
import { checkAllowance } from "@/lib/entitlements";

/**
 * Read and request one branch's story.
 *
 * GET never generates — it reads a row and, when there isn't one, asks the
 * queue whether a job is in flight. That is the whole "no LLM call in a request
 * path" rule as it applies here: the page renders a state, never a wait.
 *
 * There is deliberately no status column backing this (unlike Digest). A story
 * either exists at this branch's head sha or it doesn't, and "generating" is a
 * fact the queue already knows — a column would just be a second copy of it to
 * keep in sync.
 */

type StoryResponse =
  | { status: "ready"; story: BranchStoryBody; model: string; generatedAt: string; insightId: string }
  | { status: "pending" }
  | { status: "failed" }
  | { status: "none"; canGenerate: boolean; reason?: "plan" | "quota" | "ai_disabled" };

async function loadContext(repoId: string, branchName: string | null) {
  const repo = await prisma.repo.findUnique({
    where: { id: repoId },
    select: { id: true, owner: true, name: true, isPrivate: true, installationId: true, aiEnabled: true },
  });
  if (!repo) return { error: NextResponse.json({ error: "not found" }, { status: 404 }) } as const;

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) {
    return { error: NextResponse.json({ error: "not found" }, { status: 404 }) } as const;
  }
  if (!branchName) {
    return { error: NextResponse.json({ error: "branch is required" }, { status: 400 }) } as const;
  }

  const branch = await prisma.branch.findUnique({
    where: { repoId_name: { repoId, name: branchName } },
    select: { headSha: true },
  });
  if (!branch?.headSha) {
    return { error: NextResponse.json({ error: "branch not found" }, { status: 404 }) } as const;
  }

  return { repo, userId, branchName, headSha: branch.headSha } as const;
}

export async function GET(request: NextRequest, ctx: RouteContext<"/api/repos/[id]/branch-story">) {
  const { id: repoId } = await ctx.params;
  const found = await loadContext(repoId, request.nextUrl.searchParams.get("branch"));
  if ("error" in found) return found.error;
  const { repo, userId, branchName, headSha } = found;

  const insight = await prisma.insight.findUnique({
    where: {
      repoId_subjectType_subjectKey_kind_promptVersion: {
        repoId,
        subjectType: "branch",
        subjectKey: branchStorySubjectKey(branchName, headSha),
        kind: "branch_story",
        promptVersion: BRANCH_STORY_PROMPT_VERSION,
      },
    },
    select: { id: true, body: true, model: true, createdAt: true },
  });

  if (insight) {
    return NextResponse.json({
      status: "ready",
      story: insight.body as BranchStoryBody,
      model: insight.model,
      generatedAt: insight.createdAt.toISOString(),
      insightId: insight.id,
    } satisfies StoryResponse);
  }

  const jobState = await insightJobState(branchStoryJobId(repoId, branchName, headSha));
  if (jobState) return NextResponse.json({ status: jobState } satisfies StoryResponse);

  if (!repo.aiEnabled) {
    return NextResponse.json({ status: "none", canGenerate: false, reason: "ai_disabled" } satisfies StoryResponse);
  }
  // Told before the click, not after: a disabled button with a reason beats a
  // button that accepts the click and silently drops it.
  const allowance = userId ? await checkAllowance(userId, "branch_story") : null;
  return NextResponse.json({
    status: "none",
    canGenerate: Boolean(userId) && (allowance?.allowed ?? false),
    ...(allowance && !allowance.allowed ? { reason: allowance.reason } : {}),
  } satisfies StoryResponse);
}

export async function POST(request: NextRequest, ctx: RouteContext<"/api/repos/[id]/branch-story">) {
  const { id: repoId } = await ctx.params;
  const found = await loadContext(repoId, request.nextUrl.searchParams.get("branch"));
  if ("error" in found) return found.error;
  const { repo, userId, branchName, headSha } = found;

  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  // Re-checked here rather than trusted from the UI: this endpoint is directly
  // callable, and generating a story reads the repo's source code.
  if (!repo.aiEnabled) return NextResponse.json({ error: "AI is not enabled for this repo" }, { status: 403 });

  const allowance = await checkAllowance(userId, "branch_story");
  if (!allowance.allowed) {
    return NextResponse.json(
      {
        error:
          allowance.reason === "plan"
            ? "Branch stories aren't included on your plan"
            : `Monthly limit reached (${allowance.used}/${allowance.limit})`,
      },
      { status: 402 }
    );
  }

  await enqueueBranchStory(repoId, branchName, headSha, userId);
  return NextResponse.json({ status: "pending" } satisfies StoryResponse);
}
