/**
 * Build order step 3 (backend_spec.md §9): pull one hardcoded repo's
 * commits/branches/merges via Octokit GraphQL, normalize into the `events`
 * shape (backend_spec.md §4/§5), and dump JSON. No DB — proves the
 * ingestion + normalization logic in isolation before wiring Postgres.
 *
 * Usage: npx tsx scripts/ingest-test.ts [owner] [repo]
 * Optional: set GITHUB_TOKEN env var to raise the rate limit above 60/hr.
 */
import { Octokit } from "octokit";
import { writeFileSync } from "node:fs";

type NormalizedEvent = {
  type: "commit" | "merge" | "branch_created" | "pr_merged";
  sha: string | null;
  parent_shas: string[];
  author_login: string | null;
  author_name: string | null;
  author_email: string | null;
  branch: string | null;
  timestamp: string;
  message_summary: string | null;
};

const HISTORY_PAGE_SIZE = 100;
const HISTORY_MAX_COMMITS = 500; // cap for the isolated test script
const PR_PAGE_SIZE = 50;
const REF_PAGE_SIZE = 50;

async function main() {
  const [owner = "vercel", name = "next.js"] = process.argv.slice(2);
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    console.warn(
      "No GITHUB_TOKEN set — running unauthenticated (60 req/hr limit)."
    );
  }

  const octokit = new Octokit(token ? { auth: token } : {});
  const events: NormalizedEvent[] = [];

  // 1. Default branch commit history -> 'commit' / 'merge' events
  let cursor: string | null = null;
  let defaultBranchName = "";
  let fetched = 0;

  do {
    const page: DefaultBranchHistoryPage = await octokit.graphql(
      /* GraphQL */ `
        query (
          $owner: String!
          $name: String!
          $pageSize: Int!
          $after: String
        ) {
          repository(owner: $owner, name: $name) {
            defaultBranchRef {
              name
              target {
                ... on Commit {
                  history(first: $pageSize, after: $after) {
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
      { owner, name, pageSize: HISTORY_PAGE_SIZE, after: cursor }
    );

    const branchRef = page.repository.defaultBranchRef;
    if (!branchRef?.target) break;
    defaultBranchName = branchRef.name;

    for (const commit of branchRef.target.history.nodes) {
      const parentShas = commit.parents.nodes.map((p) => p.oid);
      events.push({
        type: parentShas.length > 1 ? "merge" : "commit",
        sha: commit.oid,
        parent_shas: parentShas,
        author_login: commit.author?.user?.login ?? null,
        author_name: commit.author?.name ?? null,
        author_email: commit.author?.email ?? null,
        branch: defaultBranchName,
        timestamp: commit.committedDate,
        message_summary: commit.messageHeadline ?? null,
      });
    }

    fetched += branchRef.target.history.nodes.length;
    cursor = branchRef.target.history.pageInfo.hasNextPage
      ? branchRef.target.history.pageInfo.endCursor
      : null;
  } while (cursor && fetched < HISTORY_MAX_COMMITS);

  // 2. Merged PRs -> 'pr_merged' events
  const prPage: PullRequestsPage = await octokit.graphql(
    /* GraphQL */ `
      query ($owner: String!, $name: String!, $pageSize: Int!) {
        repository(owner: $owner, name: $name) {
          pullRequests(
            states: MERGED
            first: $pageSize
            orderBy: { field: UPDATED_AT, direction: DESC }
          ) {
            nodes {
              number
              title
              mergedAt
              mergeCommit {
                oid
              }
              author {
                login
              }
            }
          }
        }
      }
    `,
    { owner, name, pageSize: PR_PAGE_SIZE }
  );

  for (const pr of prPage.repository.pullRequests.nodes) {
    if (!pr.mergedAt) continue;
    events.push({
      type: "pr_merged",
      sha: pr.mergeCommit?.oid ?? null,
      parent_shas: [],
      author_login: pr.author?.login ?? null,
      author_name: null,
      author_email: null,
      branch: defaultBranchName,
      timestamp: pr.mergedAt,
      message_summary: `#${pr.number} ${pr.title}`,
    });
  }

  // 3. Branch refs -> 'branch_created' events (HEAD only, not full history)
  const refPage: RefsPage = await octokit.graphql(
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
    { owner, name, pageSize: REF_PAGE_SIZE }
  );

  for (const ref of refPage.repository.refs.nodes) {
    if (!ref.target) continue;
    events.push({
      type: "branch_created",
      sha: ref.target.oid,
      parent_shas: [],
      author_login: null,
      author_name: null,
      author_email: null,
      branch: ref.name,
      timestamp: ref.target.committedDate,
      message_summary: null,
    });
  }

  const outPath = new URL("./ingest-test-output.json", import.meta.url);
  writeFileSync(outPath, JSON.stringify(events, null, 2));
  console.log(
    `Wrote ${events.length} normalized events for ${owner}/${name} to ${outPath.pathname}`
  );
  console.log(
    `  commit: ${events.filter((e) => e.type === "commit").length}, ` +
      `merge: ${events.filter((e) => e.type === "merge").length}, ` +
      `pr_merged: ${events.filter((e) => e.type === "pr_merged").length}, ` +
      `branch_created: ${events.filter((e) => e.type === "branch_created").length}`
  );
}

type DefaultBranchHistoryPage = {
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

type PullRequestsPage = {
  repository: {
    pullRequests: {
      nodes: Array<{
        number: number;
        title: string;
        mergedAt: string | null;
        mergeCommit: { oid: string } | null;
        author: { login: string } | null;
      }>;
    };
  };
};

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

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
