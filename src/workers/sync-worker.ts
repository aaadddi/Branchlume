import { Worker, type Job } from "bullmq";
import { createRedisConnection } from "../lib/redis.ts";
import { prisma } from "../lib/prisma.ts";
import { REPO_SYNC_QUEUE, repoSyncQueue, type RepoSyncJobData } from "../lib/queue.ts";
import {
  getOctokit,
  fetchCommitHistoryPage,
  fetchMergedPRs,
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

async function processRepoSync(job: Job<RepoSyncJobData>) {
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
    return;
  }

  // Merged PRs + branch HEADs + tags + the live PR snapshot are cheap enough
  // to refetch in full each run; the unique (repo_id, sha, type, branch)
  // constraint makes re-inserts a no-op, and PR rows are a full upsert by
  // (repo_id, number) below.
  const [prResult, refEvents, tagEvents, prSnapshots, issueSnapshots] = await Promise.all([
    fetchMergedPRs(octokit, repo.owner, repo.name),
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
    data: { lastSyncedAt: syncCompletedAt, lastSyncedCursor: null, lastActivityAt: latestActivityAt },
  });
}

export function createSyncWorker() {
  return new Worker<RepoSyncJobData>(REPO_SYNC_QUEUE, processRepoSync, {
    connection: createRedisConnection(),
    concurrency: 3,
  });
}
