import { Worker } from "bullmq";
import { createRedisConnection } from "../lib/redis.ts";
import { prisma } from "../lib/prisma.ts";
import { REPO_SYNC_QUEUE, RESYNC_SCAN_QUEUE, repoSyncQueue, resyncScanQueue, repoSyncJobId } from "../lib/queue.ts";
import { nextSyncDueAt } from "../lib/resync-schedule.ts";

// NOT importing repoSyncStatus from ../lib/repos.ts here — that file uses
// @/ path aliases (Next-only), which don't resolve under this worker's plain
// `node` execution (see github-app.ts's identical note). Unneeded anyway:
// the lastSyncedAt-not-null filter below already implies "synced" by
// repoSyncStatus's own definition.

// How often the scanner ticks. Individual repos are throttled far more
// coarsely than this by nextSyncDueAt's tiers — this just bounds how late a
// newly-due repo can be picked up.
const SCAN_INTERVAL_MS = 15 * 60 * 1000;

// Per-tick fan-out cap, most-overdue first — bounds GitHub API usage
// regardless of how many repos are due at once. Repos left over stay due
// and get picked up on a later tick.
const MAX_REPOS_PER_TICK = 25;

// Bounded candidate set to scan per tick, oldest-checked first. Filtering
// "due" happens in JS via nextSyncDueAt rather than in SQL — fine at current
// scale; revisit with a due-date-aware query if the repo table grows large.
const CANDIDATE_POOL_SIZE = 200;

async function scanForDueRepos() {
  const candidates = await prisma.repo.findMany({
    where: { lastSyncedAt: { not: null } },
    select: { id: true, lastSyncedAt: true, lastActivityAt: true },
    orderBy: { lastSyncedAt: "asc" },
    take: CANDIDATE_POOL_SIZE,
  });

  const now = Date.now();
  const due = candidates
    .map((repo) => ({ repo, dueAt: nextSyncDueAt({ lastSyncedAt: repo.lastSyncedAt!, lastActivityAt: repo.lastActivityAt }) }))
    .filter(({ dueAt }) => dueAt.getTime() <= now)
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
    .slice(0, MAX_REPOS_PER_TICK);

  for (const { repo } of due) {
    await repoSyncQueue.add(REPO_SYNC_QUEUE, { repoId: repo.id }, { jobId: repoSyncJobId(repo.id) });
  }

  return { scanned: candidates.length, enqueued: due.length };
}

export function createResyncScanWorker() {
  return new Worker(RESYNC_SCAN_QUEUE, scanForDueRepos, {
    connection: createRedisConnection(),
    concurrency: 1,
  });
}

/** Registers the recurring tick once. upsertJobScheduler is idempotent by its scheduler id — restarting the worker updates the existing scheduler instead of creating a duplicate. */
export async function scheduleResyncScan() {
  await resyncScanQueue.upsertJobScheduler("resync-scan-tick", { every: SCAN_INTERVAL_MS }, { name: "scan" });
}
