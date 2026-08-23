import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { COMMIT_WHY_PROMPT_VERSION, buildWhyChain, whySubjectKey, type CommitWhyBody, type WhyLink } from "@/lib/commit-why";
import { enqueueCommitWhy, commitWhyJobId, insightJobState } from "@/lib/queue";
import { checkAllowance } from "@/lib/entitlements";

/**
 * Why one commit happened.
 *
 * Unlike the other insight endpoints, GET always returns the evidence chain —
 * built by SQL, free, and useful on its own — regardless of whether a narrative
 * exists. The chain is the feature; the sentence is the convenience, so a
 * reader out of quota still gets the thing worth having.
 */

type WhyResponse = {
  chain: WhyLink[];
  narrative: { status: "ready"; body: CommitWhyBody; model: string; generatedAt: string; insightId: string } | { status: "pending" } | { status: "failed" } | { status: "none"; canGenerate: boolean; reason?: "plan" | "quota" | "ai_disabled" };
};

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
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    return { error: NextResponse.json({ error: "not a commit sha" }, { status: 400 }) } as const;
  }
  return { repo, userId } as const;
}

export async function GET(_request: NextRequest, ctx: RouteContext<"/api/repos/[id]/commits/[sha]/why">) {
  const { id: repoId, sha } = await ctx.params;
  const found = await loadContext(repoId, sha);
  if ("error" in found) return found.error;
  const { repo, userId } = found;

  // The chain has to be built before the row can be looked up: it IS the cache
  // key (see whySubjectKey), so a chain that has since improved correctly
  // misses the answer generated from the weaker one.
  const chain = await buildWhyChain(repoId, sha);
  const insight = await prisma.insight.findUnique({
    where: {
      repoId_subjectType_subjectKey_kind_promptVersion: {
        repoId,
        subjectType: "commit",
        subjectKey: whySubjectKey(sha, chain),
        kind: "why",
        promptVersion: COMMIT_WHY_PROMPT_VERSION,
      },
    },
    select: { id: true, body: true, model: true, createdAt: true },
  });

  if (insight) {
    return NextResponse.json({
      chain,
      narrative: {
        status: "ready",
        body: insight.body as CommitWhyBody,
        model: insight.model,
        generatedAt: insight.createdAt.toISOString(),
        insightId: insight.id,
      },
    } satisfies WhyResponse);
  }

  const jobState = await insightJobState(commitWhyJobId(repoId, sha));
  if (jobState) return NextResponse.json({ chain, narrative: { status: jobState } } satisfies WhyResponse);

  if (!repo.aiEnabled) {
    return NextResponse.json({
      chain,
      narrative: { status: "none", canGenerate: false, reason: "ai_disabled" },
    } satisfies WhyResponse);
  }

  const allowance = userId ? await checkAllowance(userId, "why") : null;
  return NextResponse.json({
    chain,
    narrative: {
      status: "none",
      // Two commits of evidence is the floor the generator enforces; offering a
      // button that is guaranteed to come back "not enough history" wastes a
      // click and a little of the reader's trust.
      canGenerate: Boolean(userId) && (allowance?.allowed ?? false) && chain.length >= 2,
      ...(allowance && !allowance.allowed ? { reason: allowance.reason } : {}),
    },
  } satisfies WhyResponse);
}

export async function POST(_request: NextRequest, ctx: RouteContext<"/api/repos/[id]/commits/[sha]/why">) {
  const { id: repoId, sha } = await ctx.params;
  const found = await loadContext(repoId, sha);
  if ("error" in found) return found.error;
  const { repo, userId } = found;

  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (!repo.aiEnabled) return NextResponse.json({ error: "AI is not enabled for this repo" }, { status: 403 });

  const allowance = await checkAllowance(userId, "why");
  if (!allowance.allowed) {
    return NextResponse.json(
      {
        error:
          allowance.reason === "plan"
            ? "\"Why did this change\" is a Pro feature"
            : `Monthly limit reached (${allowance.used}/${allowance.limit})`,
      },
      { status: 402 }
    );
  }

  await enqueueCommitWhy(repoId, sha, userId);
  return NextResponse.json({ status: "pending" });
}
