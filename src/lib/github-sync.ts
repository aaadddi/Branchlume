import { Octokit } from "octokit";

export type NormalizedEvent = {
  type: "commit" | "merge" | "branch_created" | "pr_merged" | "release_tag";
  sha: string | null;
  parentShas: string[];
  authorLogin: string | null;
  authorName: string | null;
  authorEmail: string | null;
  branch: string | null;
  timestamp: Date;
  messageSummary: string | null;
};

const HISTORY_PAGE_SIZE = 100;

/**
 * `token` lets a caller use a specific user's own GitHub OAuth token
 * (required for private repos — see resolveSyncToken in user-github.ts);
 * otherwise falls back to the shared app-level token used for public repos.
 */
export function getOctokit(token?: string): Octokit {
  const auth = token ?? process.env.GITHUB_SYNC_TOKEN;
  return new Octokit(auth ? { auth } : {});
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
            author: {
              name: string | null;
              email: string | null;
              user: { login: string } | null;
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
                    author {
                      name
                      email
                      user {
                        login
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
        branch: branchRef.name,
        timestamp: new Date(commit.committedDate),
        messageSummary: commit.messageHeadline ?? null,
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
      nodes: Array<{
        number: number;
        title: string;
        createdAt: string;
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

/** A branch's diverge/rejoin span, derived from its merged PR — see branches.ts. */
export type BranchSpine = {
  name: string;
  baseSha: string | null;
  baseRefName: string | null;
  headSha: string | null;
  createdAt: Date;
  mergedAt: Date;
  commitCount: number;
  uniqueAuthors: number;
};

// Commit author identities are sampled from at most this many commits per PR
// (via the same `commits` connection used for totalCount) to keep payload
// size bounded — unique_authors is an approximation for PRs bigger than this.
const AUTHOR_SAMPLE_SIZE = 100;

/** Recently merged PRs, newest-first. Caller filters by `since` client-side. */
export async function fetchMergedPRs(
  octokit: Octokit,
  owner: string,
  name: string,
  pageSize = 50
): Promise<{ events: NormalizedEvent[]; branches: BranchSpine[] }> {
  const page: PullRequestsPage = await octokit.graphql(
    /* GraphQL */ `
      query ($owner: String!, $name: String!, $pageSize: Int!, $authorSampleSize: Int!) {
        repository(owner: $owner, name: $name) {
          pullRequests(
            states: MERGED
            first: $pageSize
            orderBy: { field: UPDATED_AT, direction: DESC }
          ) {
            nodes {
              number
              title
              createdAt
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
    { owner, name, pageSize, authorSampleSize: AUTHOR_SAMPLE_SIZE }
  );

  const merged = page.repository.pullRequests.nodes.filter((pr) => pr.mergedAt);

  const events: NormalizedEvent[] = merged.map((pr) => ({
    type: "pr_merged",
    sha: pr.mergeCommit?.oid ?? null,
    parentShas: [],
    authorLogin: pr.author?.login ?? null,
    authorName: null,
    authorEmail: null,
    // The PR's source branch, not the default branch it merged into —
    // this is what makes the branch-lane view meaningful.
    branch: pr.headRefName,
    timestamp: new Date(pr.mergedAt as string),
    messageSummary: `#${pr.number} ${pr.title}`,
  }));

  // PR createdAt/commit count approximate the branch's real lifespan/size
  // (we don't walk each branch's own commit history — too many extra API
  // calls per repo) — good enough for the significance score and lane span.
  const branches: BranchSpine[] = merged.map((pr) => {
    const authorIds = new Set(
      pr.commits.nodes.map((n) => n.commit.author?.user?.login ?? n.commit.author?.email ?? "unknown")
    );
    return {
      name: pr.headRefName,
      baseSha: pr.baseRefOid,
      baseRefName: pr.baseRefName,
      // headRefOid is null once the branch is deleted (the common case after
      // merge) — fall back to the merge commit itself as the head marker.
      headSha: pr.headRefOid ?? pr.mergeCommit?.oid ?? null,
      createdAt: new Date(pr.createdAt),
      mergedAt: new Date(pr.mergedAt as string),
      commitCount: pr.commits.totalCount,
      uniqueAuthors: authorIds.size,
    };
  });

  return { events, branches };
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
      branch: null,
      timestamp: new Date(resolved.committedDate),
      messageSummary: ref.name,
    });
  }
  return events;
}
