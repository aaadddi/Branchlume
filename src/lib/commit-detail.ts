import { redis } from "./redis.ts";
import { getOctokit } from "./github-sync.ts";

/**
 * Relative .ts imports, not extensionless: this module became reachable from
 * the standalone worker (plain `node`, no bundler resolution) when commit
 * explanations started falling back to it for branch commits. Same rule as
 * lib/queue.ts.
 *
 * Fetch-or-cache for a single commit's full detail (message, author, and
 * per-file additions/deletions) — shared by the commit-detail route and the
 * change-chips batch route, so a commit opened through either path warms the
 * same Redis entry for the other. Extracted from what was
 * /api/repos/[id]/commits/[sha]/route.ts's own inline logic.
 *
 * No TTL: a commit's diff is immutable once it exists, so a cache hit never
 * needs to be revalidated against GitHub.
 */

const CACHE_KEY = (owner: string, name: string, sha: string) => `commit:${owner}/${name}:${sha}`;

type GitHubCommitResponse = {
  sha: string;
  commit: {
    message: string;
    author: { name: string; email: string; date: string } | null;
  };
  author: { login: string } | null;
  parents: Array<{ sha: string }>;
  stats?: { additions: number; deletions: number; total: number };
  files?: Array<{
    filename: string;
    status: string;
    additions: number;
    deletions: number;
    changes: number;
  }>;
};

export type CommitDetail = {
  sha: string;
  message: string;
  author: { login: string | null; name: string | null; email: string | null; date: string | null };
  parentShas: string[];
  stats: { additions: number; deletions: number; total: number } | null;
  files: Array<{ filename: string; status: string; additions: number; deletions: number; changes: number }>;
};

export async function getCommitDetail(
  token: string | undefined,
  owner: string,
  name: string,
  sha: string
): Promise<CommitDetail> {
  const cacheKey = CACHE_KEY(owner, name, sha);
  const cached = await redis.get(cacheKey);
  if (cached) return JSON.parse(cached) as CommitDetail;

  const octokit = getOctokit(token);
  const res = await octokit.request("GET /repos/{owner}/{repo}/commits/{ref}", { owner, repo: name, ref: sha });
  const commit = res.data as GitHubCommitResponse;

  const detail: CommitDetail = {
    sha: commit.sha,
    message: commit.commit.message,
    author: {
      login: commit.author?.login ?? null,
      name: commit.commit.author?.name ?? null,
      email: commit.commit.author?.email ?? null,
      date: commit.commit.author?.date ?? null,
    },
    parentShas: commit.parents.map((p) => p.sha),
    stats: commit.stats ?? null,
    files: (commit.files ?? []).map((f) => ({
      filename: f.filename,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      changes: f.changes,
    })),
  };

  await redis.set(cacheKey, JSON.stringify(detail));
  return detail;
}
