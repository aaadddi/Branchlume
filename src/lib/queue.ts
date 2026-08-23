import { Queue } from "bullmq";
import { createRedisConnection, redis } from "./redis.ts";

export type RepoSyncJobData = {
  repoId: string;
  // Present when a user's own "sync" click created this job — the worker
  // uses that user's stored GitHub token instead of the shared one, which
  // is required for private repos and is otherwise just as valid for public
  // ones. Absent for manual re-syncs / curated-repo refreshes.
  syncAsUserId?: string;
  // "pr-only" (see enqueuePullRequestOnlySync) skips the commit-history walk
  // entirely — just fetchPullRequests + upsertPullRequests. Absent means a
  // normal full sync. Only pull_request/pull_request_review/check_suite
  // webhooks request this; push still triggers a full sync since only a push
  // can change commit history.
  mode?: "pr-only";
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

// How long a sync is allowed to hold its lock before we assume whatever
// acquired it died without releasing (process crash, OOM kill) and let a new
// sync through anyway. This is a dead-man's-switch, not the normal release
// path — see releaseRepoSyncLock — so it's set generously above any realistic
// sync duration rather than tuned tight.
const SYNC_LOCK_TTL_SEC = 30 * 60;

function syncLockKey(repoId: string): string {
  return `repo-sync-lock:${repoId}`;
}

/**
 * Guards "only one sync in flight per repo" across however many BullMQ jobs
 * that sync actually takes. A large repo's paginated sync hands off to a
 * fresh continuation job per MAX_PAGES_PER_RUN chunk (see sync-worker.ts) —
 * BullMQ's own jobId dedup can't express "these N jobs are one logical sync,"
 * since the continuation deliberately uses a different id than the job that
 * spawned it (reusing the same id would just no-op against the still-active
 * parent). This lock is released only when the whole chain finishes or
 * exhausts its retries — see createSyncWorker's completed/failed handlers.
 */
export async function acquireRepoSyncLock(repoId: string): Promise<boolean> {
  const result = await redis.set(syncLockKey(repoId), "1", "EX", SYNC_LOCK_TTL_SEC, "NX");
  return result === "OK";
}

export async function releaseRepoSyncLock(repoId: string): Promise<void> {
  await redis.del(syncLockKey(repoId));
}

/**
 * The one place that should ever enqueue a *new* repo-sync request (manual
 * sync, add-repo, the scan poller). A continuation job within an
 * already-running sync goes straight through `repoSyncQueue.add` instead
 * (see sync-worker.ts) — it's a continuation of the same locked sync, not a
 * new one, so it must not fight this function for the lock.
 *
 * Two failure modes this guards against:
 * 1. BullMQ's jobId dedup only means "reuse this job if it exists" — a
 *    completed/failed job is kept around (removeOnComplete/removeOnFail just
 *    cap history length, they don't clear it immediately), so without
 *    checking state first, one past failure would permanently wedge every
 *    future resync for that repo behind the same dead job.
 * 2. A multi-hop sync looks "completed" in BullMQ terms as soon as its first
 *    hop hands off to a continuation — jobId state alone would let a second,
 *    fully independent sync start concurrently with that still-running
 *    continuation, both racing to write lastSyncedCursor/lastSyncedAt. The
 *    lock (held for the life of the whole chain, not one job) is what
 *    actually prevents that.
 */
export async function enqueueRepoSync(
  repoId: string,
  syncAsUserId?: string
): Promise<{ enqueued: boolean }> {
  const jobId = repoSyncJobId(repoId);
  const existing = await repoSyncQueue.getJob(jobId);
  if (existing && ["completed", "failed"].includes(await existing.getState())) {
    await existing.remove();
  }

  const acquired = await acquireRepoSyncLock(repoId);
  if (!acquired) return { enqueued: false }; // already syncing (possibly mid-continuation) — let it run

  try {
    await repoSyncQueue.add(REPO_SYNC_QUEUE, { repoId, syncAsUserId }, { jobId });
    return { enqueued: true };
  } catch (err) {
    await releaseRepoSyncLock(repoId);
    throw err;
  }
}

/** Separate id namespace from repoSyncJobId — a pr-only refresh must never dedupe against (or block on) a full sync for the same repo. No `:` for the same reason as repoSyncJobId. */
function prOnlySyncJobId(repoId: string): string {
  return `pr-only-${repoId}`;
}

/**
 * The lightweight counterpart to enqueueRepoSync, for pull_request/
 * pull_request_review/check_suite webhooks — those only ever need
 * `PullRequest` rows refreshed, not a full commit-history walk. Deliberately
 * doesn't touch acquireRepoSyncLock: a pr-only job never writes
 * lastSyncedCursor/lastSyncedAt (the only things that lock protects), and
 * upsertPullRequests is a natural-key upsert, safe to run concurrently with
 * an in-progress full sync for the same repo. Still dedupes against itself
 * via BullMQ's own jobId, same as enqueueRepoSync, so a burst of review/CI
 * webhooks for one repo collapses into a single pending refresh.
 */
export async function enqueuePullRequestOnlySync(repoId: string): Promise<{ enqueued: boolean }> {
  const jobId = prOnlySyncJobId(repoId);
  const existing = await repoSyncQueue.getJob(jobId);
  if (existing && ["completed", "failed"].includes(await existing.getState())) {
    await existing.remove();
  }
  await repoSyncQueue.add(REPO_SYNC_QUEUE, { repoId, mode: "pr-only" }, { jobId });
  return { enqueued: true };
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

// --- Insight generation (ROADMAP.md R1) ---

/**
 * `userId` is who asked, which is who pays: their own API key runs the call if
 * they have one, and the quota is counted against them (lib/entitlements.ts).
 * Nullable because not every insight has a person behind it — a scheduled
 * digest has a repo but no clicker, and runs on the deployment's own key.
 *
 * It is NOT part of the job id: two users asking for the same window want the
 * same digest, and the second one should collapse onto the first job rather
 * than pay for a duplicate. Whoever got there first is billed; the inputHash
 * cache means the second pays nothing either way.
 */
export type InsightJobData =
  | {
      kind: "window";
      repoId: string;
      userId: string | null;
      /** ISO strings, not Dates — BullMQ round-trips job data through JSON. */
      windowStart: string;
      windowEnd: string;
    }
  | { kind: "branch"; repoId: string; userId: string | null; branch: string }
  | { kind: "story"; repoId: string; userId: string | null; branch: string }
  | { kind: "explain"; repoId: string; userId: string | null; sha: string }
  | { kind: "why"; repoId: string; userId: string | null; sha: string }
  | { kind: "compare"; repoId: string; userId: string | null; branch: string }
  | { kind: "architecture"; repoId: string; userId: string | null }
  | { kind: "risk"; repoId: string; userId: string | null; branch: string };

export const INSIGHT_QUEUE = "insight";

const globalForInsightQueue = globalThis as unknown as {
  insightQueue: Queue<InsightJobData> | undefined;
};

/**
 * Deliberately its own queue rather than another mode on repo-sync. Different
 * failure semantics (an LLM 429 is transient and cheap to retry; a sync
 * failure marks the repo as failed in the UI), different concurrency (bounded
 * by provider rate limits, not GitHub's), and — the reason that matters — a
 * wedged or slow insight job must never delay or hold the lock on a repo
 * sync. Sync is the product's foundation; insights sit on top of it.
 */
export const insightQueue =
  globalForInsightQueue.insightQueue ??
  new Queue<InsightJobData>(INSIGHT_QUEUE, {
    connection: createRedisConnection(),
    defaultJobOptions: {
      // Fewer than repo-sync's 5: past a couple of attempts an insight failure
      // is a bad prompt or an oversized window, not a blip, and each retry
      // costs real tokens.
      attempts: 3,
      backoff: { type: "exponential", delay: 10_000 },
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 500 },
    },
  });

if (process.env.NODE_ENV !== "production") globalForInsightQueue.insightQueue = insightQueue;

/**
 * One job per (repo, window). The jobId makes that dedup automatic: a webhook
 * burst, a manual refresh, and the nightly scheduler all asking for today's
 * digest collapse into a single job — and therefore a single billed call.
 * No colons, BullMQ reserves them as its own key separator.
 */
export function insightJobId(repoId: string, windowStart: string, windowEnd: string): string {
  return `${repoId}-${windowStart}-${windowEnd}`.replace(/[:.]/g, "");
}

/** Same dedup shape as insightJobId, keyed by branch instead of a window — repeated clicks on "Generate" for the same branch collapse into one job. */
export function branchInsightJobId(repoId: string, branch: string): string {
  return `${repoId}-branch-${branch}`.replace(/[:./]/g, "-");
}

/** Shared by both enqueue functions below — same completed/failed-job trap enqueueRepoSync documents, so both need the same guard. */
async function enqueueInsightJob(jobId: string, data: InsightJobData): Promise<{ enqueued: boolean }> {
  const existing = await insightQueue.getJob(jobId);
  if (existing) {
    const state = await existing.getState();
    if (["completed", "failed"].includes(state)) await existing.remove();
    else return { enqueued: false }; // already queued or running
  }
  await insightQueue.add(INSIGHT_QUEUE, data, { jobId });
  return { enqueued: true };
}

export async function enqueueDigest(
  repoId: string,
  windowStart: Date,
  windowEnd: Date,
  userId: string | null = null
): Promise<{ enqueued: boolean }> {
  const windowStartIso = windowStart.toISOString();
  const windowEndIso = windowEnd.toISOString();
  const jobId = insightJobId(repoId, windowStartIso, windowEndIso);
  return enqueueInsightJob(jobId, {
    kind: "window",
    repoId,
    userId,
    windowStart: windowStartIso,
    windowEnd: windowEndIso,
  });
}

/**
 * Job id is keyed by head sha, matching the insight's own subject key: two
 * people asking for the same branch at the same commit collapse onto one job,
 * and a new commit is a genuinely different job rather than a no-op dedupe
 * against the previous one.
 */
export async function enqueueBranchStory(
  repoId: string,
  branch: string,
  headSha: string,
  userId: string | null = null
): Promise<{ enqueued: boolean }> {
  return enqueueInsightJob(branchStoryJobId(repoId, branch, headSha), { kind: "story", repoId, userId, branch });
}

/**
 * Keyed by head sha as well as branch, so a new commit is a genuinely different
 * job rather than a no-op dedupe against the previous one.
 *
 * Same sanitising as the helpers above, for the same reason stated there:
 * BullMQ reserves `:` as its own key separator and rejects a custom id
 * containing one. Slashes and dots go too — branch names are full of them.
 */
export const branchStoryJobId = (repoId: string, branch: string, headSha: string) =>
  `${repoId}-story-${branch}-${headSha}`.replace(/[:./]/g, "-");

/**
 * Whether a job for these exact inputs is still in flight. The story UI has no
 * status row of its own (unlike Digest) — an insight either exists or does not
 * — so "generating" is answered by the queue itself rather than by a column
 * that would have to be kept in sync with it.
 */
export async function insightJobState(jobId: string): Promise<"pending" | "failed" | null> {
  const job = await insightQueue.getJob(jobId);
  if (!job) return null;
  const state = await job.getState();
  if (state === "failed") return "failed";
  if (state === "completed") return null;
  return "pending";
}

/**
 * A commit is immutable, so its job id needs no version component — the same
 * sha is always the same work, and repeated clicks collapse onto one job.
 */
export async function enqueueCommitExplanation(
  repoId: string,
  sha: string,
  userId: string | null = null
): Promise<{ enqueued: boolean }> {
  return enqueueInsightJob(commitExplainJobId(repoId, sha), { kind: "explain", repoId, userId, sha });
}

export const commitExplainJobId = (repoId: string, sha: string) => `${repoId}-explain-${sha}`;

export async function enqueueCommitWhy(
  repoId: string,
  sha: string,
  userId: string | null = null
): Promise<{ enqueued: boolean }> {
  return enqueueInsightJob(commitWhyJobId(repoId, sha), { kind: "why", repoId, userId, sha });
}

export const commitWhyJobId = (repoId: string, sha: string) => `${repoId}-why-${sha}`;

export async function enqueueBranchCompare(
  repoId: string,
  branch: string,
  userId: string | null = null
): Promise<{ enqueued: boolean }> {
  return enqueueInsightJob(branchCompareJobId(repoId, branch), { kind: "compare", repoId, userId, branch });
}

/** Sanitised like the other job ids — BullMQ rejects `:` and branch names are full of `/`. */
export const branchCompareJobId = (repoId: string, branch: string) =>
  `${repoId}-compare-${branch}`.replace(/[:./]/g, "-");

export async function enqueueArchitecture(
  repoId: string,
  userId: string | null = null
): Promise<{ enqueued: boolean }> {
  return enqueueInsightJob(architectureJobId(repoId), { kind: "architecture", repoId, userId });
}

/** One per repo: the subject is the whole repository, so two people asking collapse onto one job. */
export const architectureJobId = (repoId: string) => `${repoId}-architecture`;

export async function enqueueBreakRisk(
  repoId: string,
  branch: string,
  userId: string | null = null
): Promise<{ enqueued: boolean }> {
  return enqueueInsightJob(breakRiskJobId(repoId, branch), { kind: "risk", repoId, userId, branch });
}

export const breakRiskJobId = (repoId: string, branch: string) =>
  `${repoId}-risk-${branch}`.replace(/[:./]/g, "-");

export async function enqueueBranchDigest(
  repoId: string,
  branch: string,
  userId: string | null = null
): Promise<{ enqueued: boolean }> {
  return enqueueInsightJob(branchInsightJobId(repoId, branch), { kind: "branch", repoId, userId, branch });
}
