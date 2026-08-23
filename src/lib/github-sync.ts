import { Octokit } from "octokit";

export type NormalizedEvent = {
  type: "commit" | "merge" | "branch_created" | "pr_merged" | "release_tag";
  sha: string | null;
  parentShas: string[];
  authorLogin: string | null;
  authorName: string | null;
  authorEmail: string | null;
  authorAvatarUrl: string | null;
  branch: string | null;
  timestamp: Date;
  messageSummary: string | null;
  /** Only commit events carry these — they feed agent attribution (lib/agent-attribution.ts). */
  messageBody?: string | null;
  committerLogin?: string | null;
};

const HISTORY_PAGE_SIZE = 100;

/**
 * The `octokit` package bundles @octokit/plugin-throttling with its own
 * default onRateLimit/onSecondaryRateLimit handlers that retry once,
 * in-process, after waiting the full `retryAfter` GitHub reports — for a
 * primary rate limit that can be up to ~1 hour. Nobody chose that; it's
 * just what you get by not passing `throttle` at all. Left alone, a
 * rate-limited request would silently block a sync job for longer than
 * SYNC_LOCK_TTL_SEC (30min, queue.ts), which lets the lock expire mid-sync
 * and a second sync start concurrently — the exact race the lock exists to
 * prevent. Always declining the retry here means the request fails
 * immediately instead, and BullMQ's own (already-understood, already-
 * audited) 5-attempt exponential backoff handles it — one retry layer,
 * not two stacked ones.
 */
function onRateLimited(kind: "primary" | "secondary") {
  return (retryAfter: number, options: { method: string; url: string }, octokit: { log: { warn: (msg: string) => void } }) => {
    octokit.log.warn(
      `[${kind} rate limit] ${options.method} ${options.url} — not auto-retrying (GitHub asked for a ${retryAfter}s wait); failing now so BullMQ's own retry/backoff takes over instead of blocking this job in-process.`
    );
    return false;
  };
}

/**
 * `token` is whatever resolveSyncToken (user-github.ts) decided to use —
 * an installation token, a specific user's own OAuth token, or another
 * RepoAccess user's token borrowed as a fallback. No shared/app-level
 * token exists here at all — every real call goes through some account's
 * own GitHub access. `undefined` means resolveSyncToken found nobody with
 * usable access; this makes an unauthenticated request in that case rather
 * than guessing with a credential that isn't actually anyone's. Callers
 * that can't tolerate `undefined` here should check for it themselves
 * before calling (see sync-worker.ts's UnrecoverableError check).
 */
export function getOctokit(token?: string): Octokit {
  return new Octokit({
    ...(token ? { auth: token } : {}),
    throttle: {
      onRateLimit: onRateLimited("primary"),
      onSecondaryRateLimit: onRateLimited("secondary"),
    },
  });
}

type CommitHistoryPage = {
  repository: {
    defaultBranchRef: {
      name: string;
      target: {
        history: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: Array<{
            oid: string;
            committedDate: string;
            messageHeadline: string | null;
            messageBody: string | null;
            committer: { user: { login: string } | null } | null;
            author: {
              name: string | null;
              email: string | null;
              user: { login: string; avatarUrl: string } | null;
            } | null;
            parents: { nodes: Array<{ oid: string }> };
          }>;
        };
      } | null;
    } | null;
  };
};

/**
 * One page of the default branch's commit history, newest-first.
 * Pass `after` to continue an initial-sync pagination walk, or `since`
 * (ISO8601) for an incremental sync that only wants recent commits.
 */
export async function fetchCommitHistoryPage(
  octokit: Octokit,
  owner: string,
  name: string,
  opts: { after?: string | null; since?: string | null }
): Promise<{
  branchName: string;
  events: NormalizedEvent[];
  hasNextPage: boolean;
  endCursor: string | null;
} | null> {
  const page: CommitHistoryPage = await octokit.graphql(
    /* GraphQL */ `
      query (
        $owner: String!
        $name: String!
        $pageSize: Int!
        $after: String
        $since: GitTimestamp
      ) {
        repository(owner: $owner, name: $name) {
          defaultBranchRef {
            name
            target {
              ... on Commit {
                history(first: $pageSize, after: $after, since: $since) {
                  pageInfo {
                    hasNextPage
                    endCursor
                  }
                  nodes {
                    oid
                    committedDate
                    messageHeadline
                    messageBody
                    committer {
                      user {
                        login
                      }
                    }
                    author {
                      name
                      email
                      user {
                        login
                        avatarUrl
                      }
                    }
                    parents(first: 10) {
                      nodes {
                        oid
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    `,
    {
      owner,
      name,
      pageSize: HISTORY_PAGE_SIZE,
      after: opts.after ?? null,
      since: opts.since ?? null,
    }
  );

  const branchRef = page.repository.defaultBranchRef;
  if (!branchRef?.target) return null;

  const events: NormalizedEvent[] = branchRef.target.history.nodes.map(
    (commit) => {
      const parentShas = commit.parents.nodes.map((p) => p.oid);
      return {
        type: parentShas.length > 1 ? "merge" : "commit",
        sha: commit.oid,
        parentShas,
        authorLogin: commit.author?.user?.login ?? null,
        authorName: commit.author?.name ?? null,
        authorEmail: commit.author?.email ?? null,
        authorAvatarUrl: commit.author?.user?.avatarUrl ?? null,
        branch: branchRef.name,
        timestamp: new Date(commit.committedDate),
        messageSummary: commit.messageHeadline ?? null,
        messageBody: commit.messageBody ?? null,
        committerLogin: commit.committer?.user?.login ?? null,
      };
    }
  );

  return {
    branchName: branchRef.name,
    events,
    hasNextPage: branchRef.target.history.pageInfo.hasNextPage,
    endCursor: branchRef.target.history.pageInfo.endCursor,
  };
}

type PullRequestsPage = {
  repository: {
    pullRequests: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<{
        number: number;
        title: string;
        createdAt: string;
        updatedAt: string;
        mergedAt: string | null;
        headRefName: string;
        headRefOid: string | null;
        baseRefOid: string | null;
        baseRefName: string;
        mergeCommit: { oid: string } | null;
        author: { login: string } | null;
        commits: {
          totalCount: number;
          nodes: Array<{
            commit: {
              author: { user: { login: string } | null; email: string | null } | null;
            };
          }>;
        };
      }>;
    };
  };
};

/**
 * A branch's diverge/(re)join span, derived from its PR — see branches.ts.
 * `mergedAt` is null for a still-open PR: the branch hasn't rejoined
 * anything yet, so its lane renders as ongoing (through "now") rather than
 * ending at a merge point that hasn't happened.
 */
export type BranchSpine = {
  name: string;
  baseSha: string | null;
  baseRefName: string | null;
  headSha: string | null;
  createdAt: Date;
  mergedAt: Date | null;
  commitCount: number;
  uniqueAuthors: number;
  contributorLogins: string[];
};

// Commit author identities are sampled from at most this many commits per PR
// (via the same `commits` connection used for totalCount) to keep payload
// size bounded — unique_authors is an approximation for PRs bigger than this.
//
// Was 100, which dominated the cost of every sync: 50 PRs x 100 commit nodes
// re-fetched on every tick (~144 ticks/day on the 10-minute activity tier)
// to produce one integer per branch. 25 is ample for both consumers —
// UNIQUE_AUTHORS_CAP in branches.ts saturates the significance score at 5
// authors, and the timeline's avatar stack shows ~4 faces before "+N".
const AUTHOR_SAMPLE_SIZE = 25;

/** One page of the PR walk, plus where to resume. */
export type PRBranchPage = {
  events: NormalizedEvent[];
  branches: BranchSpine[];
  endCursor: string | null;
  hasNextPage: boolean;
  /** True when an incremental walk hit a PR at/older than `since` — everything beyond it is unchanged. */
  stoppedAtCutoff: boolean;
};

/** How to walk the PR connection: once through all of history, or only over what changed. */
export type PRWalkOptions =
  /**
   * One-time full history walk, oldest-first. CREATED_AT ASC specifically:
   * creation dates are immutable, so a PR updated mid-walk can't reshuffle
   * the ordering and cause the cursor to skip rows — which UPDATED_AT
   * ordering would, and which is exactly the kind of silent hole that makes
   * a chronological timeline lie about gaps in its history.
   */
  | { mode: "backfill"; after: string | null }
  /**
   * Steady state. UPDATED_AT DESC and stop at the first PR not touched since
   * the last sync: anything that changed necessarily sorts above that
   * cutoff, so everything past it is already current. This is what makes a
   * paginated sync *cheaper* than the old fixed first-50 fetch — a quiet
   * repo now stops on page one instead of hauling the same 50 PRs (and
   * their commit samples) every single tick.
   *
   * `after` lets the caller keep paginating when a whole page came back
   * changed (a quiet repo on a 7-day tier can wake up to more than one
   * page of activity). Updated-at ordering can shift under a walk if a PR
   * is touched mid-pagination, but the cutoff is the *previous* sync's
   * timestamp, so anything missed is still newer than it and gets picked
   * up on the next tick rather than lost.
   */
  | { mode: "incremental"; since: Date; after: string | null };

/**
 * One page of open+merged PRs — the source for both merge events (open PRs
 * produce none, only ever from the `mergedAt` subset below) and every branch
 * the timeline draws (both, since an unmerged branch is still real, just one
 * still growing toward "now"). Closed-without-merging PRs are deliberately
 * excluded: no meaningful diverge/rejoin shape for a branch that never landed.
 *
 * Page ordering and the stop condition come from `walk` — see PRWalkOptions.
 * The caller drives pagination (sync-worker.ts) because how far to keep
 * going is its decision: a per-run page budget during backfill, or "until
 * nothing has changed" in steady state.
 */
export async function fetchPRBranches(
  octokit: Octokit,
  owner: string,
  name: string,
  walk: PRWalkOptions,
  pageSize = 50
): Promise<PRBranchPage> {
  const page: PullRequestsPage = await octokit.graphql(
    /* GraphQL */ `
      query (
        $owner: String!
        $name: String!
        $pageSize: Int!
        $authorSampleSize: Int!
        $after: String
        $order: IssueOrder!
      ) {
        repository(owner: $owner, name: $name) {
          pullRequests(states: [OPEN, MERGED], first: $pageSize, after: $after, orderBy: $order) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              number
              title
              createdAt
              updatedAt
              mergedAt
              headRefName
              headRefOid
              baseRefOid
              baseRefName
              mergeCommit {
                oid
              }
              author {
                login
              }
              commits(first: $authorSampleSize) {
                totalCount
                nodes {
                  commit {
                    author {
                      user {
                        login
                      }
                      email
                    }
                  }
                }
              }
            }
          }
        }
      }
    `,
    {
      owner,
      name,
      pageSize,
      authorSampleSize: AUTHOR_SAMPLE_SIZE,
      after: walk.after,
      order:
        walk.mode === "backfill"
          ? { field: "CREATED_AT", direction: "ASC" }
          : { field: "UPDATED_AT", direction: "DESC" },
    }
  );

  const { pageInfo, nodes } = page.repository.pullRequests;

  // Incremental walks are ordered newest-updated-first, so the first
  // untouched PR means every one after it is untouched too — drop the tail
  // and tell the caller to stop paginating.
  let stoppedAtCutoff = false;
  let prs = nodes;
  if (walk.mode === "incremental") {
    const cutoff = walk.since.getTime();
    const firstStale = nodes.findIndex((pr) => new Date(pr.updatedAt).getTime() <= cutoff);
    if (firstStale !== -1) {
      prs = nodes.slice(0, firstStale);
      stoppedAtCutoff = true;
    }
  }

  const merged = prs.filter((pr) => pr.mergedAt);

  const events: NormalizedEvent[] = merged.map((pr) => ({
    type: "pr_merged",
    sha: pr.mergeCommit?.oid ?? null,
    parentShas: [],
    authorLogin: pr.author?.login ?? null,
    authorName: null,
    authorEmail: null,
    authorAvatarUrl: null,
    // The PR's source branch, not the default branch it merged into —
    // this is what makes the branch-lane view meaningful.
    branch: pr.headRefName,
    timestamp: new Date(pr.mergedAt as string),
    messageSummary: `#${pr.number} ${pr.title}`,
  }));

  // PR createdAt/commit count approximate the branch's real lifespan/size
  // (we don't walk each branch's own commit history — too many extra API
  // calls per repo) — good enough for the significance score and lane span.
  // Every fetched PR (open or merged) gets a spine, not just merged — an
  // open branch is a real lane, just one still growing toward "now".
  const branches: BranchSpine[] = prs.map((pr) => {
    const authorIds = new Set(
      pr.commits.nodes.map((n) => n.commit.author?.user?.login ?? n.commit.author?.email ?? "unknown")
    );
    // Logins only, and deliberately a subset of authorIds above: a commit
    // authored by an email with no linked GitHub account is a real
    // contributor (so it counts toward uniqueAuthors) but has no account to
    // pull an avatar from, so there's nothing for the timeline to render.
    const contributorLogins = [
      ...new Set(pr.commits.nodes.map((n) => n.commit.author?.user?.login).filter((l): l is string => !!l)),
    ];
    return {
      name: pr.headRefName,
      baseSha: pr.baseRefOid,
      baseRefName: pr.baseRefName,
      // headRefOid is null once the branch is deleted (the common case after
      // merge) — fall back to the merge commit itself as the head marker.
      // Always present for a still-open PR (the branch hasn't been deleted).
      headSha: pr.headRefOid ?? pr.mergeCommit?.oid ?? null,
      createdAt: new Date(pr.createdAt),
      mergedAt: pr.mergedAt ? new Date(pr.mergedAt) : null,
      commitCount: pr.commits.totalCount,
      uniqueAuthors: authorIds.size,
      contributorLogins,
    };
  });

  return {
    events,
    branches,
    endCursor: pageInfo.endCursor,
    hasNextPage: pageInfo.hasNextPage,
    stoppedAtCutoff,
  };
}

export type PullRequestSnapshot = {
  number: number;
  title: string;
  authorLogin: string | null;
  state: "open" | "closed" | "merged";
  isDraft: boolean;
  headRefName: string;
  baseRefName: string;
  createdAt: Date;
  updatedAt: Date;
  closedAt: Date | null;
  mergedAt: Date | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  commentCount: number;
  reviewDecision: string | null;
  labels: string[];
  checkStatus: "success" | "failure" | "pending" | null;
  mergedByLogin: string | null;
  reviewers: string[];
  body: string | null;
  reviews: Array<{ authorLogin: string | null; state: string; body: string | null; submittedAt: Date | null }>;
};

/**
 * PR descriptions and review bodies are stored to give Branch Story the one
 * thing a diff can't show — stated intent — but a PR template can be thousands
 * of characters of checklist that says nothing, and every one of these
 * characters is eventually a prompt token. Cap at ingest rather than at prompt
 * build time, so the cost is paid once and the database doesn't hold text no
 * feature will ever read.
 */
const PR_BODY_LIMIT = 4000;
const REVIEW_BODY_LIMIT = 2000;

const truncate = (text: string | null | undefined, limit: number): string | null => {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  return trimmed.length > limit ? `${trimmed.slice(0, limit)}\n[truncated]` : trimmed;
};

type PullRequestSnapshotPage = {
  repository: {
    pullRequests: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<{
        number: number;
        title: string;
        state: "OPEN" | "CLOSED" | "MERGED";
        isDraft: boolean;
        author: { login: string } | null;
        headRefName: string;
        baseRefName: string;
        createdAt: string;
        updatedAt: string;
        closedAt: string | null;
        mergedAt: string | null;
        additions: number;
        deletions: number;
        changedFiles: number;
        comments: { totalCount: number };
        reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
        labels: { nodes: Array<{ name: string }> };
        mergedBy: { login: string } | null;
        body: string | null;
        latestReviews: {
          nodes: Array<{
            author: { login: string } | null;
            state: string;
            body: string | null;
            submittedAt: string | null;
          }>;
        };
        commits: {
          nodes: Array<{
            commit: {
              statusCheckRollup: { state: "EXPECTED" | "ERROR" | "FAILURE" | "PENDING" | "SUCCESS" } | null;
            };
          }>;
        };
      }>;
    };
  };
};

const CHECK_STATE_MAP: Record<string, "success" | "failure" | "pending"> = {
  SUCCESS: "success",
  ERROR: "failure",
  FAILURE: "failure",
  PENDING: "pending",
  EXPECTED: "pending",
};

/** One page of PR snapshots, plus where to resume. See PRBranchPage. */
export type PullRequestSnapshotPageResult = {
  snapshots: PullRequestSnapshot[];
  endCursor: string | null;
  hasNextPage: boolean;
  stoppedAtCutoff: boolean;
};

/**
 * PRs regardless of state (open/closed/merged), with review + CI status —
 * the data the dashboard's "needs attention" and "open PRs" views run on,
 * and the per-branch stats (changed files, labels, reviewers) the timeline
 * cards render.
 *
 * Walked the same way as fetchPRBranches — see PRWalkOptions — but over its
 * own cursor, since including CLOSED makes this a different result set.
 */
export async function fetchPullRequests(
  octokit: Octokit,
  owner: string,
  name: string,
  walk: PRWalkOptions,
  pageSize = 50
): Promise<PullRequestSnapshotPageResult> {
  const page: PullRequestSnapshotPage = await octokit.graphql(
    /* GraphQL */ `
      query ($owner: String!, $name: String!, $pageSize: Int!, $after: String, $order: IssueOrder!) {
        repository(owner: $owner, name: $name) {
          pullRequests(states: [OPEN, MERGED, CLOSED], first: $pageSize, after: $after, orderBy: $order) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              number
              title
              state
              isDraft
              author {
                login
              }
              headRefName
              baseRefName
              createdAt
              updatedAt
              closedAt
              mergedAt
              additions
              deletions
              changedFiles
              comments {
                totalCount
              }
              reviewDecision
              labels(first: 10) {
                nodes {
                  name
                }
              }
              mergedBy {
                login
              }
              body
              latestReviews(first: 10) {
                nodes {
                  author {
                    login
                  }
                  state
                  body
                  submittedAt
                }
              }
              commits(last: 1) {
                nodes {
                  commit {
                    statusCheckRollup {
                      state
                    }
                  }
                }
              }
            }
          }
        }
      }
    `,
    {
      owner,
      name,
      pageSize,
      after: walk.after,
      order:
        walk.mode === "backfill"
          ? { field: "CREATED_AT", direction: "ASC" }
          : { field: "UPDATED_AT", direction: "DESC" },
    }
  );

  const { pageInfo, nodes } = page.repository.pullRequests;

  let stoppedAtCutoff = false;
  let prs = nodes;
  if (walk.mode === "incremental") {
    const cutoff = walk.since.getTime();
    const firstStale = nodes.findIndex((pr) => new Date(pr.updatedAt).getTime() <= cutoff);
    if (firstStale !== -1) {
      prs = nodes.slice(0, firstStale);
      stoppedAtCutoff = true;
    }
  }

  const snapshots = prs.map((pr) => {
    const rollupState = pr.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null;
    return {
      number: pr.number,
      title: pr.title,
      authorLogin: pr.author?.login ?? null,
      state: pr.state.toLowerCase() as "open" | "closed" | "merged",
      isDraft: pr.isDraft,
      headRefName: pr.headRefName,
      baseRefName: pr.baseRefName,
      createdAt: new Date(pr.createdAt),
      updatedAt: new Date(pr.updatedAt),
      closedAt: pr.closedAt ? new Date(pr.closedAt) : null,
      mergedAt: pr.mergedAt ? new Date(pr.mergedAt) : null,
      additions: pr.additions,
      deletions: pr.deletions,
      changedFiles: pr.changedFiles,
      commentCount: pr.comments.totalCount,
      reviewDecision: pr.reviewDecision,
      labels: pr.labels.nodes.map((l) => l.name),
      checkStatus: rollupState ? CHECK_STATE_MAP[rollupState] : null,
      mergedByLogin: pr.mergedBy?.login ?? null,
      reviewers: [
        ...new Set(pr.latestReviews.nodes.map((r) => r.author?.login).filter((l): l is string => !!l)),
      ],
      body: truncate(pr.body, PR_BODY_LIMIT),
      // A review with no body is a bare approve click — it carries a verdict
      // (already in reviewDecision/reviewers) and nothing else, so it is not
      // worth a row or a prompt line.
      reviews: pr.latestReviews.nodes
        .filter((r) => truncate(r.body, REVIEW_BODY_LIMIT) !== null)
        .map((r) => ({
          authorLogin: r.author?.login ?? null,
          state: r.state,
          body: truncate(r.body, REVIEW_BODY_LIMIT),
          submittedAt: r.submittedAt ? new Date(r.submittedAt) : null,
        })),
    };
  });

  return { snapshots, endCursor: pageInfo.endCursor, hasNextPage: pageInfo.hasNextPage, stoppedAtCutoff };
}

export type IssueSnapshot = {
  number: number;
  title: string;
  authorLogin: string | null;
  state: "open" | "closed";
  labels: string[];
  assignees: string[];
  commentCount: number;
  createdAt: Date;
  updatedAt: Date;
  closedAt: Date | null;
};

type IssueSnapshotPage = {
  repository: {
    issues: {
      nodes: Array<{
        number: number;
        title: string;
        state: "OPEN" | "CLOSED";
        author: { login: string } | null;
        labels: { nodes: Array<{ name: string }> };
        assignees: { nodes: Array<{ login: string }> };
        comments: { totalCount: number };
        createdAt: string;
        updatedAt: string;
        closedAt: string | null;
      }>;
    };
  };
};

/**
 * The most recently updated issues regardless of state — same "recency over
 * completeness" tradeoff as fetchPullRequests (Phase 4, roadmap: optional,
 * lower priority — only pulled in if Branchlume wants a foothold in
 * project-tracking, not just Git history).
 */
export async function fetchIssues(
  octokit: Octokit,
  owner: string,
  name: string,
  pageSize = 50
): Promise<IssueSnapshot[]> {
  const page: IssueSnapshotPage = await octokit.graphql(
    /* GraphQL */ `
      query ($owner: String!, $name: String!, $pageSize: Int!) {
        repository(owner: $owner, name: $name) {
          issues(first: $pageSize, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes {
              number
              title
              state
              author {
                login
              }
              labels(first: 10) {
                nodes {
                  name
                }
              }
              assignees(first: 10) {
                nodes {
                  login
                }
              }
              comments {
                totalCount
              }
              createdAt
              updatedAt
              closedAt
            }
          }
        }
      }
    `,
    { owner, name, pageSize }
  );

  return page.repository.issues.nodes.map((issue) => ({
    number: issue.number,
    title: issue.title,
    authorLogin: issue.author?.login ?? null,
    state: issue.state.toLowerCase() as "open" | "closed",
    labels: issue.labels.nodes.map((l) => l.name),
    assignees: issue.assignees.nodes.map((a) => a.login),
    commentCount: issue.comments.totalCount,
    createdAt: new Date(issue.createdAt),
    updatedAt: new Date(issue.updatedAt),
    closedAt: issue.closedAt ? new Date(issue.closedAt) : null,
  }));
}

type RefsPage = {
  repository: {
    refs: {
      nodes: Array<{
        name: string;
        target: { oid: string; committedDate: string } | null;
      }>;
    };
  };
};

/** Current HEAD of every branch (not full history per-branch). */
export async function fetchBranchRefs(
  octokit: Octokit,
  owner: string,
  name: string,
  pageSize = 50
): Promise<NormalizedEvent[]> {
  const page: RefsPage = await octokit.graphql(
    /* GraphQL */ `
      query ($owner: String!, $name: String!, $pageSize: Int!) {
        repository(owner: $owner, name: $name) {
          refs(refPrefix: "refs/heads/", first: $pageSize) {
            nodes {
              name
              target {
                ... on Commit {
                  oid
                  committedDate
                }
              }
            }
          }
        }
      }
    `,
    { owner, name, pageSize }
  );

  return page.repository.refs.nodes
    .filter((ref) => ref.target)
    .map((ref) => ({
      type: "branch_created",
      sha: ref.target!.oid,
      parentShas: [],
      authorLogin: null,
      authorName: null,
      authorEmail: null,
      authorAvatarUrl: null,
      branch: ref.name,
      timestamp: new Date(ref.target!.committedDate),
      messageSummary: null,
    }));
}

type TagsPage = {
  repository: {
    refs: {
      nodes: Array<{
        name: string;
        target:
          | { __typename: "Commit"; oid: string; committedDate: string }
          | { __typename: "Tag"; target: { oid: string; committedDate: string } | null }
          | { __typename: string };
      }>;
    };
  };
};

/**
 * Release tags, resolved to the commit they point at. Lightweight tags
 * point straight at a commit; annotated tags point at a Tag object which
 * itself points at the commit — GraphQL's inline fragments unwrap both.
 */
export async function fetchTags(
  octokit: Octokit,
  owner: string,
  name: string,
  pageSize = 100
): Promise<NormalizedEvent[]> {
  const page: TagsPage = await octokit.graphql(
    /* GraphQL */ `
      query ($owner: String!, $name: String!, $pageSize: Int!) {
        repository(owner: $owner, name: $name) {
          refs(refPrefix: "refs/tags/", first: $pageSize) {
            nodes {
              name
              target {
                __typename
                ... on Commit {
                  oid
                  committedDate
                }
                ... on Tag {
                  target {
                    ... on Commit {
                      oid
                      committedDate
                    }
                  }
                }
              }
            }
          }
        }
      }
    `,
    { owner, name, pageSize }
  );

  const events: NormalizedEvent[] = [];
  for (const ref of page.repository.refs.nodes) {
    const resolved =
      ref.target.__typename === "Commit"
        ? (ref.target as { oid: string; committedDate: string })
        : ref.target.__typename === "Tag"
          ? (ref.target as { target: { oid: string; committedDate: string } | null }).target
          : null;
    if (!resolved) continue;
    events.push({
      type: "release_tag",
      sha: resolved.oid,
      parentShas: [],
      authorLogin: null,
      authorName: null,
      authorEmail: null,
      authorAvatarUrl: null,
      branch: null,
      timestamp: new Date(resolved.committedDate),
      messageSummary: ref.name,
    });
  }
  return events;
}
