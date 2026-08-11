import { prisma } from "./prisma.ts";
import { Prisma } from "../generated/prisma/client.js";

const GRANULARITY_UNITS = ["day", "week", "month"] as const;

/**
 * Recomputes day/week/month aggregate buckets touched by events in
 * [from, to]. Scoped to that range, not a full-table GROUP BY
 * (backend_spec.md §4) — safe to call after every batch of new events.
 */
export async function rollupAggregates(repoId: string, from: Date, to: Date) {
  for (const unit of GRANULARITY_UNITS) {
    // Reused as the same raw fragment in SELECT and GROUP BY so Postgres
    // sees byte-identical expressions — a `${unit}` parameter interpolated
    // twice becomes two distinct placeholders and fails GROUP BY matching.
    const bucketExpr = Prisma.raw(`date_trunc('${unit}', "timestamp")::date`);

    await prisma.$executeRaw`
      INSERT INTO aggregates (repo_id, bucket_start, granularity, commit_count, merge_count, unique_authors)
      SELECT
        repo_id,
        ${bucketExpr} AS bucket_start,
        ${unit}::"Granularity" AS granularity,
        count(*) FILTER (WHERE type = 'commit') AS commit_count,
        count(*) FILTER (WHERE type = 'merge') AS merge_count,
        count(DISTINCT author_login) FILTER (WHERE author_login IS NOT NULL) AS unique_authors
      FROM events
      WHERE repo_id = ${repoId}
        AND "timestamp" >= ${from}
        AND "timestamp" <= ${to}
      GROUP BY repo_id, ${bucketExpr}
      ON CONFLICT (repo_id, bucket_start, granularity)
      DO UPDATE SET
        commit_count = EXCLUDED.commit_count,
        merge_count = EXCLUDED.merge_count,
        unique_authors = EXCLUDED.unique_authors
    `;
  }
}
