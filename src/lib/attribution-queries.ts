import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { areaOf } from "@/lib/commit-files";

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
  /**
   * Where agent work actually lands, most agent-written first.
   *
   * Only areas whose file history has been recorded appear — CommitFile fills
   * in a few commits per sync — so `coverage` states how much of the window
   * this is computed from. A percentage from 3 of 40 commits is not wrong, but
   * presenting it without that denominator would be.
   */
  areas: Array<{ area: string; agent: number; human: number; total: number }>;
  areaCoverage: { commitsWithFiles: number; commitsTotal: number };
  /**
   * How much of the agent number is evidence and how much is deduction.
   *
   * "72% agent-written" is only a fact for commits that said so. Reporting the
   * split is what keeps the headline honest without discarding the cadence
   * signal, which is real and would otherwise be invisible.
   */
  confidence: { verified: number; inferred: number; unknown: number };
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
    areas: [], areaCoverage: { commitsWithFiles: 0, commitsTotal: 0 },
    confidence: { verified: 0, inferred: 0, unknown: 0 },
  };
  if (repoIds.length === 0) return empty;

  const commitWhere = {
    repoId: { in: repoIds },
    type: "commit" as const,
    ...(since ? { timestamp: { gte: since } } : {}),
  };

  const [byKind, byAgent, byConfidence, mergedPRs, mergedWithoutApproval] = await Promise.all([
    prisma.event.groupBy({ by: ["authorKind"], where: commitWhere, _count: { _all: true } }),
    prisma.event.groupBy({
      by: ["agentName"],
      where: { ...commitWhere, authorKind: "agent" },
      _count: { _all: true },
    }),
    prisma.event.groupBy({
      by: ["attributionConfidence"],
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
        // Explicitly OR'd with null rather than `{ not: "APPROVED" }` alone.
        // SQL's three-valued logic makes `<> 'APPROVED'` false for NULL, so the
        // bare not-filter silently skipped every PR that was never reviewed —
        // which is the entire population this stat exists to count. It read
        // "0 of 15 landed with no approving review" on a repo where the answer
        // was 15 of 15. The comment here has always claimed null was covered;
        // now it is.
        OR: [{ reviewDecision: null }, { reviewDecision: { not: "APPROVED" } }],
        ...(since ? { mergedAt: { gte: since } } : {}),
      },
    }),
  ]);

  // Where the work landed. One join from commits to their recorded paths; the
  // bucketing itself happens in JS because areaOf is a product decision, not a
  // SQL expression, and it must match the anomaly widget's exactly.
  const filePairs = await prisma.$queryRaw<Array<{ path: string; author_kind: string | null }>>`
    SELECT cf.path, e.author_kind
    FROM events e
    JOIN commit_files cf ON cf.repo_id = e.repo_id AND cf.sha = e.sha
    WHERE e.repo_id = ANY(${repoIds})
      AND e.type = 'commit'
      ${since ? Prisma.sql`AND e.timestamp >= ${since}` : Prisma.empty}
  `;

  const areaTotals = new Map<string, { agent: number; human: number; total: number }>();
  for (const row of filePairs) {
    const area = areaOf(row.path);
    const entry = areaTotals.get(area) ?? { agent: 0, human: 0, total: 0 };
    if (row.author_kind === "agent") entry.agent++;
    else if (row.author_kind === "human") entry.human++;
    entry.total++;
    areaTotals.set(area, entry);
  }

  // Sorted by the number the reader can SEE. An earlier version ordered by
  // absolute agent file count while displaying a percentage, so an 80% area sat
  // below a 55% one and the list looked broken. The volume floor stops a
  // single-file area at 100% from topping it — three changes is not a pattern.
  const MIN_AREA_CHANGES = 3;
  const areas = [...areaTotals.entries()]
    .map(([area, v]) => ({ area, ...v }))
    .filter((a) => a.total >= MIN_AREA_CHANGES)
    .sort((a, b) => b.agent / b.total - a.agent / a.total || b.total - a.total)
    .slice(0, 5);

  const [commitsWithFiles, commitsTotal] = await Promise.all([
    prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT COUNT(DISTINCT e.sha) AS n
      FROM events e
      JOIN commit_files cf ON cf.repo_id = e.repo_id AND cf.sha = e.sha
      WHERE e.repo_id = ANY(${repoIds})
        AND e.type = 'commit'
        ${since ? Prisma.sql`AND e.timestamp >= ${since}` : Prisma.empty}
    `.then((r) => Number(r[0]?.n ?? 0)),
    prisma.event.count({ where: commitWhere }),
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
    areas,
    areaCoverage: { commitsWithFiles, commitsTotal },
    confidence: {
      verified: byConfidence.find((r) => r.attributionConfidence === "verified")?._count._all ?? 0,
      inferred: byConfidence.find((r) => r.attributionConfidence === "inferred")?._count._all ?? 0,
      // Agent-classified with no confidence recorded: rows written before this
      // column existed. Honestly different from either tier, and the backfill
      // script is what shrinks it.
      unknown: byConfidence.find((r) => r.attributionConfidence === null)?._count._all ?? 0,
    },
  };
}
