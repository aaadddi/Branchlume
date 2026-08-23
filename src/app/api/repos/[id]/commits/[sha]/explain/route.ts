import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { COMMIT_EXPLAIN_PROMPT_VERSION, type CommitExplainBody } from "@/lib/commit-explain";
import { enqueueCommitExplanation, commitExplainJobId, insightJobState } from "@/lib/queue";
import { checkAllowance } from "@/lib/entitlements";

/**
 * Read and request one commit's explanation. Same shape as the branch-story
 * route: GET never generates, it reads a row and otherwise asks the queue
 * whether a job is in flight.
 */

type ExplainResponse =
  | { status: "ready"; explanation: CommitExplainBody; model: string; generatedAt: string; insightId: string }
  | { status: "pending" }
  | { status: "failed" }
  | { status: "none"; canGenerate: boolean; reason?: "plan" | "quota" | "ai_disabled" };

async function loadContext(repoId: string, sha: string) {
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

  // Shape-checked, not existence-checked. Requiring an Event row looked like a
  // tighter guard but was simply wrong: Event only covers the default branch,
  // so it rejected every feature-branch commit — the ones this feature is most
  // wanted on. Access is already established above, and a caller with repo
  // access can read any sha in it anyway, so the only thing left worth
  // enforcing is that the value is a sha rather than something being smuggled
  // into a GitHub API path.
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    return { error: NextResponse.json({ error: "not a commit sha" }, { status: 400 }) } as const;
  }

  return { repo, userId } as const;
}

export async function GET(_request: NextRequest, ctx: RouteContext<"/api/repos/[id]/commits/[sha]/explain">) {
  const { id: repoId, sha } = await ctx.params;
  const found = await loadContext(repoId, sha);
  if ("error" in found) return found.error;
  const { repo, userId } = found;

  const insight = await prisma.insight.findUnique({
    where: {
      repoId_subjectType_subjectKey_kind_promptVersion: {
        repoId,
        subjectType: "commit",
        subjectKey: sha,
        kind: "commit_explain",
        promptVersion: COMMIT_EXPLAIN_PROMPT_VERSION,
      },
    },
    select: { id: true, body: true, model: true, createdAt: true },
  });

  if (insight) {
    return NextResponse.json({
      status: "ready",
      explanation: insight.body as CommitExplainBody,
      model: insight.model,
      generatedAt: insight.createdAt.toISOString(),
      insightId: insight.id,
    } satisfies ExplainResponse);
  }

  const jobState = await insightJobState(commitExplainJobId(repoId, sha));
  if (jobState) return NextResponse.json({ status: jobState } satisfies ExplainResponse);

  if (!repo.aiEnabled) {
    return NextResponse.json({ status: "none", canGenerate: false, reason: "ai_disabled" } satisfies ExplainResponse);
  }
  const allowance = userId ? await checkAllowance(userId, "commit_explain") : null;
  return NextResponse.json({
    status: "none",
    canGenerate: Boolean(userId) && (allowance?.allowed ?? false),
    ...(allowance && !allowance.allowed ? { reason: allowance.reason } : {}),
  } satisfies ExplainResponse);
}

export async function POST(_request: NextRequest, ctx: RouteContext<"/api/repos/[id]/commits/[sha]/explain">) {
  const { id: repoId, sha } = await ctx.params;
  const found = await loadContext(repoId, sha);
  if ("error" in found) return found.error;
  const { repo, userId } = found;

  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (!repo.aiEnabled) return NextResponse.json({ error: "AI is not enabled for this repo" }, { status: 403 });

  const allowance = await checkAllowance(userId, "commit_explain");
  if (!allowance.allowed) {
    return NextResponse.json(
      {
        error:
          allowance.reason === "plan"
            ? "Commit explanations aren't included on your plan"
            : `Monthly limit reached (${allowance.used}/${allowance.limit})`,
      },
      { status: 402 }
    );
  }

  await enqueueCommitExplanation(repoId, sha, userId);
  return NextResponse.json({ status: "pending" } satisfies ExplainResponse);
}
