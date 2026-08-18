import { Queue } from "bullmq";
import { createRedisConnection } from "./redis.ts";

export type RepoSyncJobData = {
  repoId: string;
  // Present when a user's own "sync" click created this job — the worker
  // uses that user's stored GitHub token instead of the shared one, which
  // is required for private repos and is otherwise just as valid for public
  // ones. Absent for manual re-syncs / curated-repo refreshes.
  syncAsUserId?: string;
};

export const REPO_SYNC_QUEUE = "repo-sync";

const globalForQueue = globalThis as unknown as {
  repoSyncQueue: Queue<RepoSyncJobData> | undefined;
};

export const repoSyncQueue =
  globalForQueue.repoSyncQueue ??
  new Queue<RepoSyncJobData>(REPO_SYNC_QUEUE, {
    connection: createRedisConnection(),
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 500 },
    },
  });

if (process.env.NODE_ENV !== "production")
  globalForQueue.repoSyncQueue = repoSyncQueue;

/** A deterministic id per repo so BullMQ dedupes: adding a repo-sync job for
 * a repo that already has one waiting/active/delayed just returns the
 * existing job instead of creating a second one. Shared by every enqueue
 * site (manual sync, add-repo, webhook-triggered resync, the scan poller)
 * so none of them can race each other into duplicate work. No `:` — BullMQ
 * rejects colons in custom job ids (reserved as its own Redis key separator).
 * The queue is single-purpose (repo-sync jobs only), so the bare repoId is
 * already unique; no prefix needed. */
export function repoSyncJobId(repoId: string): string {
  return repoId;
}

export const RESYNC_SCAN_QUEUE = "resync-scan";

const globalForScanQueue = globalThis as unknown as {
  resyncScanQueue: Queue | undefined;
};

export const resyncScanQueue =
  globalForScanQueue.resyncScanQueue ??
  new Queue(RESYNC_SCAN_QUEUE, { connection: createRedisConnection() });

if (process.env.NODE_ENV !== "production")
  globalForScanQueue.resyncScanQueue = resyncScanQueue;
