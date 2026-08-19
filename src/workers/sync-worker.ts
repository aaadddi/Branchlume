import { Worker, UnrecoverableError, type Job } from "bullmq";
import { createRedisConnection } from "../lib/redis.ts";
import { prisma } from "../lib/prisma.ts";
import { REPO_SYNC_QUEUE, repoSyncQueue, releaseRepoSyncLock, type RepoSyncJobData } from "../lib/queue.ts";
import {
  getOctokit,
  fetchCommitHistoryPage,
  fetchPRBranches,
  fetchBranchRefs,
  fetchTags,
  fetchPullRequests,
  fetchIssues,
  type NormalizedEvent,
} from "../lib/github-sync.ts";
import { insertEvents } from "../lib/insert-events.ts";
import { rollupAggregates } from "../lib/aggregates.ts";
import { upsertBranches } from "../lib/branches.ts";
import { upsertPullRequests } from "../lib/pull-requests.ts";
import { upsertIssues } from "../lib/issues.ts";
import { resolveSyncToken } from "../lib/user-github.ts";

// Safety cap so one job invocation can't run forever on a huge repo;
// the remainder continues as a re-enqueued job (backend_spec.md §5 step 6:
// "don't lose the cursor position on partial failure").
const MAX_PAGES_PER_RUN = 20;

const EPOCH = new Date(0);

/**
 * Dispatches on job.data.mode. "pr-only" is the lightweight path enqueued
 * by pull_request/pull_request_review/check_suite webhooks (see
 * enqueuePullRequestOnlySync, lib/queue.ts) — those only ever need
 * PullRequest rows refreshed, not a full commit-history walk. Everything
 * else (manual sync, add-repo, the resync-scan poller, push webhooks)
 * still runs the full sync.
 */
async function processRepoSync(job: Job<RepoSyncJobData>) {
  if (job.data.mode === "pr-only") return processPullRequestOnlySync(job);
  return processFullSync(job);
}

/**
 * No lock (see enqueuePullRequestOnlySync's doc comment — upsertPullRequests
 * is a safe-to-race natural-key upsert), no lastSyncedAt/lastSyncedCursor
 * write (this isn't "a sync completed," it's a narrow refresh layered on
 * top of whatever the last full sync established), no lastSyncError on
 * failure (a transient hiccup here shouldn't flip the repo to "Failed" when
 * the actual commit/branch data is fine) — see createSyncWorker's
 * completed/failed handlers, both gated on job.data.mode for exactly this.
 */
async function processPullRequestOnlySync(job: Job<RepoSyncJobData>) {
  const repo = await prisma.repo.findUniqueOrThrow({ where: { id: job.data.repoId } });
  const token = await resolveSyncToken(repo, job.data.syncAsUserId);
  if (!token) {
    throw new UnrecoverableError(
      `no usable GitHub token for ${repo.owner}/${repo.name} (no installation, no per-user token from any account with access)`
    );
  }
  const octokit = getOctokit(token);
  const prSnapshots = await fetchPullRequests(octokit, repo.owner, repo.name);
  await upsertPullRequests(repo.id, prSnapshots);
  return { prOnly: true };
}

async function processFullSync(job: Job<RepoSyncJobData>) {
  const repo = await prisma.repo.findUniqueOrThrow({
    where: { id: job.data.repoId },
  });

  // Fixed for the lifetime of this sync (which may span several resumed
  // job runs) so the final rollup covers the whole window exactly once,
  // regardless of how many pages/runs it took to get there.
  const previousSyncedAt = repo.lastSyncedAt;

  // Fetched fresh on every job run (including resumed ones) rather than
  // once — cheap and correct either way, since @octokit/auth-app caches
  // installation tokens in-process for their real ~59min lifetime, so this
  // only ever hits the network when the previous one has actually expired.
  const token = await resolveSyncToken(repo, job.data.syncAsUserId);
  // No shared fallback token exists (see resolveSyncToken) — if nothing
  // resolved (no installation, no requesting user's token, no other
  // RepoAccess user with one either), this repo genuinely can't sync right
  // now, public or private. Fail fast instead of burning 5 retries ×
  // exponential backoff against a call that has no chance of succeeding.
  if (!token) {
    throw new UnrecoverableError(
      `no usable GitHub token for ${repo.owner}/${repo.name} (no installation, no per-user token from any account with access)`
    );
  }
  const octokit = getOctokit(token);
  const isInitialSync = previousSyncedAt === null;
  const sinceIso = isInitialSync ? null : previousSyncedAt.toISOString();

  let afterCursor: string | null = isInitialSync ? repo.lastSyncedCursor : null;
  let pagesFetched = 0;
  let reachedEnd = false;

  // Tracks the newest event timestamp seen this run, across every source
  // below (commit history, merged PRs, branch refs, tags) — only ever moves
  // forward from whatever was already recorded. Feeds Repo.lastActivityAt,
  // which is distinct from lastSyncedAt: the latter advances on every poll
  // regardless of findings, the former only when something actually happened.
  let latestActivityAt: Date | null = repo.lastActivityAt;
  const trackActivity = (events: NormalizedEvent[]) => {
    for (const e of events) {
      if (!latestActivityAt || e.timestamp > latestActivityAt) latestActivityAt = e.timestamp;
    }
  };

  while (pagesFetched < MAX_PAGES_PER_RUN) {
    const page = await fetchCommitHistoryPage(octokit, repo.owner, repo.name, {
      after: afterCursor,
      since: sinceIso,
    });
    if (!page) {
      reachedEnd = true;
      break;
    }
    await insertEvents(repo.id, page.events);
    trackActivity(page.events);

    afterCursor = page.endCursor;
    pagesFetched++;

    if (isInitialSync) {
      // Persist progress after every page so a crash resumes here, not from scratch.
      await prisma.repo.update({
        where: { id: repo.id },
        data: { lastSyncedCursor: afterCursor },
      });
    }

    if (!page.hasNextPage) {
      reachedEnd = true;
      break;
    }
  }

  if (!reachedEnd) {
    // Hit the per-run page cap with more history left — hand off the rest
    // as a new background job. Rollup + PRs/refs/completion are deferred
    // to whichever run finally reaches the end. Carries syncAsUserId
    // forward so a private repo's continuation runs keep using the same
    // user's token. Deliberately no jobId here (unlike every other enqueue
    // site, see queue.ts's repoSyncJobId) — this job is still active under
    // that same id right now, so adding with it here would just no-op
    // against itself and silently drop the continuation.
    await repoSyncQueue.add(REPO_SYNC_QUEUE, { repoId: repo.id, syncAsUserId: job.data.syncAsUserId });
    // Tells createSyncWorker's `completed` handler not to release the
    // repo-sync lock yet — the logical sync is still running, just handed
    // off to a fresh job.
    return { reachedEnd: false };
  }

  // PR-derived branch spines + branch HEADs + tags + the live PR snapshot
  // are cheap enough to refetch in full each run; the unique
  // (repo_id, sha, type, branch) constraint makes re-inserts a no-op, and PR
  // rows are a full upsert by (repo_id, number) below.
  const [prResult, refEvents, tagEvents, prSnapshots, issueSnapshots] = await Promise.all([
    fetchPRBranches(octokit, repo.owner, repo.name),
    fetchBranchRefs(octokit, repo.owner, repo.name),
    fetchTags(octokit, repo.owner, repo.name),
    fetchPullRequests(octokit, repo.owner, repo.name),
    fetchIssues(octokit, repo.owner, repo.name),
  ]);
  const sinceMs = previousSyncedAt?.getTime() ?? 0;
  const newPrEvents = prResult.events.filter((e) => e.timestamp.getTime() > sinceMs);

  await insertEvents(repo.id, newPrEvents);
  await insertEvents(repo.id, refEvents);
  await insertEvents(repo.id, tagEvents);
  trackActivity(newPrEvents);
  trackActivity(refEvents);
  trackActivity(tagEvents);
  // Branch spines re-upsert in full each run (cheap, and keeps is_major
  // correct if a branch crosses the threshold on a later merge).
  await upsertBranches(repo.id, prResult.branches);
  // Open/closed/merged PR snapshot — feeds the dashboard's "needs attention"
  // and "open PRs" views, independent of the Event/Branch pipeline above.
  await upsertPullRequests(repo.id, prSnapshots);
  // Issue snapshot — Phase 4 (roadmap), its own repo-level tab, not folded
  // into the cross-repo Tracker dashboard.
  await upsertIssues(repo.id, issueSnapshots);

  const syncCompletedAt = new Date();
  await rollupAggregates(repo.id, previousSyncedAt ?? EPOCH, syncCompletedAt);

  await prisma.repo.update({
    where: { id: repo.id },
    data: {
      lastSyncedAt: syncCompletedAt,
      lastSyncedCursor: null,
      lastActivityAt: latestActivityAt,
      // Clear a stale failure now that a sync has actually gone through —
      // repoSyncStatus already ignores an old failure once lastSyncedAt
      // moves past it, but there's no reason to keep the dead error message
      // around for repoSyncStatus's tooltip-text callers to trip over.
      lastSyncError: null,
      lastSyncFailedAt: null,
    },
  });

  return { reachedEnd: true };
}

export function createSyncWorker() {
  const worker = new Worker<RepoSyncJobData>(REPO_SYNC_QUEUE, processRepoSync, {
    connection: createRedisConnection(),
    concurrency: 3,
  });

  // The repo-sync lock (queue.ts's acquireRepoSyncLock) spans the whole
  // multi-hop sync, not one BullMQ job — a continuation hop completing here
  // does NOT mean the sync is done (see processRepoSync's `reachedEnd`
  // return). Only release once a hop actually reaches the end, or once a hop
  // has permanently failed (no further attempts will run under this lock).
  // `job.isFailed()` checks the real state in Redis rather than comparing
  // attemptsMade to the configured limit, since an UnrecoverableError (see
  // the token check above) fails a job on its first attempt regardless of
  // how many retries were configured.
  worker.on("completed", (job) => {
    if (job.returnvalue?.reachedEnd) {
      releaseRepoSyncLock(job.data.repoId).catch((err) =>
        console.error(`[sync-worker] failed to release sync lock for repo ${job.data.repoId}:`, err)
      );
    }
  });

  worker.on("failed", (job, err) => {
    if (!job) return;
    // A pr-only job never acquired the lock (see enqueuePullRequestOnlySync)
    // — releasing it here could release a concurrent full sync's real lock
    // instead. Its failure also shouldn't flip the repo to "Failed": the
    // commit/branch data a full sync established is still fine, only the PR
    // refresh itself hiccuped.
    if (job.data.mode === "pr-only") return;
    job
      .isFailed()
      .then(async (terminallyFailed) => {
        if (!terminallyFailed) return; // will retry — don't surface a failure that hasn't actually stuck yet
        await Promise.all([
          releaseRepoSyncLock(job.data.repoId),
          prisma.repo.update({
            where: { id: job.data.repoId },
            // Truncated — this is a UI tooltip, not a log; the full stack
            // trace already went to console.error below.
            data: { lastSyncError: err.message.slice(0, 500), lastSyncFailedAt: new Date() },
          }),
        ]);
      })
      .catch((releaseErr) =>
        console.error(`[sync-worker] failed to record/release failure for repo ${job.data.repoId}:`, releaseErr)
      );
  });

  return worker;
}
