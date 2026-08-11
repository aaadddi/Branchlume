import { prisma } from "@/lib/prisma";
import type { ThumbnailBranch } from "@/components/branch-thumbnail";
import type { DailyPoint } from "@/lib/trend";

const THUMBNAIL_BRANCHES_PER_REPO = 4;
const SPARKLINE_DAYS = 14;

/**
 * Top branches per repo for the card-sized BranchThumbnail, in one query
 * regardless of how many repos are on the page — a plain findMany can't
 * limit "top N per repo" so this uses a window function instead of either
 * fetching every branch a large repo has or doing one query per repo.
 */
export async function getTopBranchesByRepo(repoIds: string[]): Promise<Map<string, ThumbnailBranch[]>> {
  if (repoIds.length === 0) return new Map();

  const rows = await prisma.$queryRaw<
    Array<{ repo_id: string; created_at: Date; merged_at: Date | null; color_index: number }>
  >`
    SELECT repo_id, created_at, merged_at, color_index FROM (
      SELECT repo_id, created_at, merged_at, color_index,
        row_number() OVER (PARTITION BY repo_id ORDER BY significance_score DESC) AS rn
      FROM branches
      WHERE repo_id = ANY(${repoIds})
    ) ranked
    WHERE rn <= ${THUMBNAIL_BRANCHES_PER_REPO}
  `;

  const map = new Map<string, ThumbnailBranch[]>();
  for (const row of rows) {
    const list = map.get(row.repo_id) ?? [];
    list.push({ createdAt: row.created_at, mergedAt: row.merged_at, colorIndex: row.color_index });
    map.set(row.repo_id, list);
  }
  return map;
}

/** Last `days` of day-granularity commit aggregates per repo, for the card sparkline. */
export async function getRecentDailyBucketsByRepo(
  repoIds: string[],
  days = SPARKLINE_DAYS
): Promise<Map<string, DailyPoint[]>> {
  if (repoIds.length === 0) return new Map();

  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const rows = await prisma.aggregate.findMany({
    where: { repoId: { in: repoIds }, granularity: "day", bucketStart: { gte: since } },
    orderBy: { bucketStart: "asc" },
    select: { repoId: true, bucketStart: true, commitCount: true },
  });

  const map = new Map<string, DailyPoint[]>();
  for (const row of rows) {
    const list = map.get(row.repoId) ?? [];
    list.push({ bucketStart: row.bucketStart, value: row.commitCount });
    map.set(row.repoId, list);
  }
  return map;
}
