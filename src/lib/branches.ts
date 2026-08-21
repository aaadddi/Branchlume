import { prisma } from "./prisma.ts";
import type { BranchSpine } from "./github-sync.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

// Caps used to normalize each raw signal into 0..1 before weighting, so a
// branch with a lot of commits crammed into a couple of days doesn't beat a
// genuinely sustained multi-week collaborative effort just because one
// signal happened to be huge. Weights sum to 1.
const COMMIT_COUNT_CAP = 50;
const LIFESPAN_DAYS_CAP = 30;
const UNIQUE_AUTHORS_CAP = 5;
const RECENCY_HALF_LIFE_DAYS = 180;

const WEIGHTS = {
  commitCount: 0.35,
  lifespan: 0.3,
  uniqueAuthors: 0.25,
  recency: 0.1,
};

/**
 * significance_score, per spec: weighted combination of commit count,
 * lifespan, unique authors, and merge recency, each capped/normalized to
 * 0..1 first. Recomputed on every sync since the recency term decays with
 * real time even for a branch whose other data hasn't changed.
 *
 * `mergedAt: null` means the branch is still open — its lifespan runs to
 * *now* rather than to a merge that hasn't happened, and its recency is
 * always maximal (an actively open branch is exactly as "current" as
 * something gets, not decaying since some past event).
 */
export function computeSignificanceScore(
  b: { createdAt: Date; mergedAt: Date | null; commitCount: number; uniqueAuthors: number },
  now: Date
): number {
  const lifespanEnd = b.mergedAt ?? now;
  const lifespanDays = (lifespanEnd.getTime() - b.createdAt.getTime()) / DAY_MS;
  const daysSinceMerge = b.mergedAt ? (now.getTime() - b.mergedAt.getTime()) / DAY_MS : 0;

  const commitScore = Math.min(b.commitCount / COMMIT_COUNT_CAP, 1);
  const lifespanScore = Math.min(Math.max(lifespanDays, 0) / LIFESPAN_DAYS_CAP, 1);
  const authorsScore = Math.min(b.uniqueAuthors / UNIQUE_AUTHORS_CAP, 1);
  const recencyScore = Math.pow(0.5, Math.max(daysSinceMerge, 0) / RECENCY_HALF_LIFE_DAYS);

  return (
    WEIGHTS.commitCount * commitScore +
    WEIGHTS.lifespan * lifespanScore +
    WEIGHTS.uniqueAuthors * authorsScore +
    WEIGHTS.recency * recencyScore
  );
}

// Fixed palette size, not a literal color list — the client resolves the
// index against whichever light/dark palette is currently active, so a
// branch's assigned slot stays stable across re-syncs and theme toggles
// without ever storing a hex value that only makes sense in one theme.
export const BRANCH_PALETTE_SIZE = 7;

/** Deterministic per-name palette slot so it stays stable across re-syncs and as the visible branch set changes. */
export function colorIndexForBranch(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return hash % BRANCH_PALETTE_SIZE;
}

/** Batched into one transaction rather than one round-trip per branch. */
export async function upsertBranches(repoId: string, branches: BranchSpine[]) {
  if (branches.length === 0) return;
  const now = new Date();
  await prisma.$transaction(
    branches.map((b) => {
      const significanceScore = computeSignificanceScore(b, now);
      const colorIndex = colorIndexForBranch(b.name);
      // Materialized so the timeline can order and paginate on it — see the
      // column's comment in schema.prisma.
      const lastActivityAt = b.mergedAt ?? b.createdAt;
      return prisma.branch.upsert({
        where: { repoId_name: { repoId, name: b.name } },
        create: {
          repoId,
          name: b.name,
          baseSha: b.baseSha,
          baseRefName: b.baseRefName,
          headSha: b.headSha,
          createdAt: b.createdAt,
          mergedAt: b.mergedAt,
          commitCount: b.commitCount,
          uniqueAuthors: b.uniqueAuthors,
          contributorLogins: b.contributorLogins,
          lastActivityAt,
          significanceScore,
          colorIndex,
        },
        update: {
          baseSha: b.baseSha,
          baseRefName: b.baseRefName,
          headSha: b.headSha,
          createdAt: b.createdAt,
          mergedAt: b.mergedAt,
          commitCount: b.commitCount,
          uniqueAuthors: b.uniqueAuthors,
          contributorLogins: b.contributorLogins,
          lastActivityAt,
          significanceScore,
          colorIndex,
        },
      });
    })
  );
}
