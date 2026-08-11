import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { redis } from "@/lib/redis";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { getOctokit } from "@/lib/github-sync";
import { resolveSyncToken } from "@/lib/user-github";

// backend_spec.md §6: lazy-loaded on click, fetched from GitHub on cache
// miss, cached indefinitely once fetched (commit data is immutable).
const CACHE_KEY = (owner: string, name: string, sha: string) =>
  `commit:${owner}/${name}:${sha}`;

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

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/repos/[id]/commits/[sha]">
) {
  const { id: repoId, sha } = await ctx.params;

  const repo = await prisma.repo.findUnique({ where: { id: repoId } });
  if (!repo) {
    return NextResponse.json({ error: "repo not found" }, { status: 404 });
  }
  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) {
    return NextResponse.json({ error: "repo not found" }, { status: 404 });
  }

  const cacheKey = CACHE_KEY(repo.owner, repo.name, sha);
  const cached = await redis.get(cacheKey);
  if (cached) {
    return NextResponse.json(JSON.parse(cached), {
      headers: { "X-Cache": "hit" },
    });
  }

  const token = await resolveSyncToken(repo.isPrivate, userId);
  const octokit = getOctokit(token);
  const res = await octokit.request(
    "GET /repos/{owner}/{repo}/commits/{ref}",
    { owner: repo.owner, repo: repo.name, ref: sha }
  );
  const commit = res.data as GitHubCommitResponse;

  const detail = {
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

  // No TTL: immutable once synced.
  await redis.set(cacheKey, JSON.stringify(detail));

  return NextResponse.json(detail, { headers: { "X-Cache": "miss" } });
}
