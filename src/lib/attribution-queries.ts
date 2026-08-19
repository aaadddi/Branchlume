import { prisma } from "@/lib/prisma";

export type AttributionStats = {
  agent: number;
  human: number;
  bot: number;
  unclassified: number;
  total: number;
  /** Commit counts per named agent, most prolific first. */
  agents: Array<{ name: string; count: number }>;
  mergedPRs: number;
  /** Merged PRs GitHub never recorded an approving review on. */
  mergedWithoutApproval: number;
};

/**
 * Who wrote the code. No LLM involved — this is a group-by over classification
 * that insertEvents already did at sync time (lib/agent-attribution.ts).
 *
 * Note on scope: commit rows only ever cover the default branch (feature-branch
 * commits are never synced — see README), so these counts describe what
 * *landed on main*, not every commit ever authored. The PR figures are
 * deliberately reported separately rather than joined to commits: without
 * per-branch commit history there is no honest way to attribute a specific PR
 * to agent-written commits, and inventing that link would put a made-up number
 * on the most quotable stat in the product.
 */
export async function getAttributionForUser(userId: string, since: Date | null): Promise<AttributionStats> {
  const access = await prisma.repoAccess.findMany({
    where: { userId, repo: { archivedAt: null } },
    select: { repoId: true },
  });
  const repoIds = access.map((a) => a.repoId);
  const empty: AttributionStats = {
    agent: 0, human: 0, bot: 0, unclassified: 0, total: 0,
    agents: [], mergedPRs: 0, mergedWithoutApproval: 0,
  };
  if (repoIds.length === 0) return empty;

  const commitWhere = {
    repoId: { in: repoIds },
    type: "commit" as const,
    ...(since ? { timestamp: { gte: since } } : {}),
  };

  const [byKind, byAgent, mergedPRs, mergedWithoutApproval] = await Promise.all([
    prisma.event.groupBy({ by: ["authorKind"], where: commitWhere, _count: { _all: true } }),
    prisma.event.groupBy({
      by: ["agentName"],
      where: { ...commitWhere, authorKind: "agent" },
      _count: { _all: true },
    }),
    prisma.pullRequest.count({
      where: { repoId: { in: repoIds }, state: "merged", ...(since ? { mergedAt: { gte: since } } : {}) },
    }),
    prisma.pullRequest.count({
      where: {
        repoId: { in: repoIds },
        state: "merged",
        // null covers "no review was ever requested or submitted" — the
        // common case for a solo repo, and exactly the gap worth surfacing.
        reviewDecision: { not: "APPROVED" },
        ...(since ? { mergedAt: { gte: since } } : {}),
      },
    }),
  ]);

  const count = (kind: string | null) => byKind.find((r) => r.authorKind === kind)?._count._all ?? 0;
  const agent = count("agent");
  const human = count("human");
  const bot = count("bot");
  const unclassified = count(null);

  return {
    agent,
    human,
    bot,
    unclassified,
    total: agent + human + bot + unclassified,
    agents: byAgent
      .map((r) => ({ name: r.agentName ?? "Unknown agent", count: r._count._all }))
      .sort((a, b) => b.count - a.count),
    mergedPRs,
    mergedWithoutApproval,
  };
}
