import { Worker } from "bullmq";
import { createRedisConnection } from "../lib/redis.ts";
import { prisma } from "../lib/prisma.ts";
import { RESYNC_SCAN_QUEUE, resyncScanQueue, enqueueRepoSync } from "../lib/queue.ts";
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

type ScanCandidate = { id: string; isPrivate: boolean; installationId: string | null };

/**
 * For a private repo with no GitHub App installation, the scanner has no
 * token of its own to sync with (see sync-worker.ts's UnrecoverableError
 * check — GITHUB_SYNC_TOKEN deliberately never covers private repos). Borrow
 * any user who both has access to the repo and a GitHub OAuth token on file,
 * same as a manual "re-sync" click would use if that user clicked it.
 */
async function resolveScanSyncUserId(repoId: string): Promise<string | undefined> {
  const access = await prisma.repoAccess.findMany({ where: { repoId }, select: { userId: true } });
  if (access.length === 0) return undefined;
  const account = await prisma.account.findFirst({
    where: { userId: { in: access.map((a) => a.userId) }, provider: "github", access_token: { not: null } },
    select: { userId: true },
  });
  return account?.userId;
}

async function scanForDueRepos() {
  const [neverSynced, candidates] = await Promise.all([
    // Never completed a first sync at all — the resync-due tiering below
    // doesn't apply (there's no lastSyncedAt to measure from), but these are
    // exactly the repos that need this scanner most: without it, a private
    // repo added with no valid token at the time just sits empty forever
    // (see the "Repos that fail their first sync are invisible to the
    // scanner forever" issue this fixes).
    prisma.repo.findMany({
      where: { lastSyncedAt: null, archivedAt: null },
      select: { id: true, isPrivate: true, installationId: true },
      orderBy: { createdAt: "asc" },
      take: MAX_REPOS_PER_TICK,
    }),
    prisma.repo.findMany({
      where: { lastSyncedAt: { not: null }, archivedAt: null },
      select: { id: true, isPrivate: true, installationId: true, lastSyncedAt: true, lastActivityAt: true },
      orderBy: { lastSyncedAt: "asc" },
      take: CANDIDATE_POOL_SIZE,
    }),
  ]);

  const now = Date.now();
  const dueForRescan: ScanCandidate[] = candidates
    .map((repo) => ({ repo, dueAt: nextSyncDueAt({ lastSyncedAt: repo.lastSyncedAt!, lastActivityAt: repo.lastActivityAt }) }))
    .filter(({ dueAt }) => dueAt.getTime() <= now)
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
    .map(({ repo }) => repo);

  // Never-synced repos first — zero data is more overdue than anything just
  // due for a routine recheck.
  const due: ScanCandidate[] = [...neverSynced, ...dueForRescan].slice(0, MAX_REPOS_PER_TICK);

  let enqueued = 0;
  for (const repo of due) {
    const needsUserToken = repo.isPrivate && !repo.installationId;
    const syncAsUserId = needsUserToken ? await resolveScanSyncUserId(repo.id) : undefined;
    // No installation and nobody with access has a usable token on file —
    // this repo genuinely can't be synced right now. Skip rather than
    // enqueue a job we already know will fail, every single tick, forever.
    if (needsUserToken && !syncAsUserId) continue;
    await enqueueRepoSync(repo.id, syncAsUserId);
    enqueued++;
  }

  return { scanned: neverSynced.length + candidates.length, enqueued };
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
