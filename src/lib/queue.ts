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
