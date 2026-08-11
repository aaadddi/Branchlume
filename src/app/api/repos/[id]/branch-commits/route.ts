import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { redis } from "@/lib/redis";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { getOctokit } from "@/lib/github-sync";
import { resolveSyncToken } from "@/lib/user-github";

// Individual commits on a feature branch were never part of the bulk sync
// (only the default branch's history + each PR's merge event are) — this is
// lazy-fetched on click, via the same base...head compare GitHub already
// computes for a PR, and cached indefinitely since merged history is
// immutable (mirrors the commit-detail cache-aside pattern).
const CACHE_KEY = (owner: string, name: string, branch: string) =>
  `branch-commits:${owner}/${name}:${branch}`;

type CompareResponse = {
  commits: Array<{
    sha: string;
    commit: { message: string; author: { name: string; email: string; date: string } | null };
    author: { login: string; avatar_url: string } | null;
    parents: Array<{ sha: string }>;
  }>;
};

export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/repos/[id]/branch-commits">
) {
  const { id: repoId } = await ctx.params;
  const branchName = request.nextUrl.searchParams.get("branch");
  if (!branchName) {
    return NextResponse.json({ error: "branch query param is required" }, { status: 400 });
  }

  const [repo, branch] = await Promise.all([
    prisma.repo.findUnique({ where: { id: repoId } }),
    prisma.branch.findUnique({ where: { repoId_name: { repoId, name: branchName } } }),
  ]);
  if (!repo) return NextResponse.json({ error: "repo not found" }, { status: 404 });
  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) {
    return NextResponse.json({ error: "repo not found" }, { status: 404 });
  }
  if (!branch) return NextResponse.json({ error: "branch not found" }, { status: 404 });
  if (!branch.baseSha || !branch.headSha) {
    return NextResponse.json({ commits: [], contributors: [] });
  }

  const cacheKey = CACHE_KEY(repo.owner, repo.name, branchName);
  const cached = await redis.get(cacheKey);
  if (cached) {
    return NextResponse.json(JSON.parse(cached), { headers: { "X-Cache": "hit" } });
  }

  const token = await resolveSyncToken(repo.isPrivate, userId);
  const octokit = getOctokit(token);
  const res = await octokit.request("GET /repos/{owner}/{repo}/compare/{basehead}", {
    owner: repo.owner,
    repo: repo.name,
    basehead: `${branch.baseSha}...${branch.headSha}`,
  });
  const compare = res.data as CompareResponse;

  // Compare API returns commits oldest-first; a commit list reads newest-first.
  const commits = compare.commits
    .map((c) => ({
      sha: c.sha,
      message: c.commit.message,
      author_login: c.author?.login ?? null,
      author_name: c.commit.author?.name ?? null,
      author_avatar: c.author?.avatar_url ?? null,
      timestamp: c.commit.author?.date ?? null,
      parent_shas: c.parents.map((p) => p.sha),
    }))
    .reverse();

  const contributorMap = new Map<
    string,
    { login: string | null; name: string | null; avatar: string | null; count: number }
  >();
  for (const c of commits) {
    const key = c.author_login ?? c.author_name ?? "unknown";
    const existing = contributorMap.get(key);
    if (existing) existing.count++;
    else contributorMap.set(key, { login: c.author_login, name: c.author_name, avatar: c.author_avatar, count: 1 });
  }
  const contributors = [...contributorMap.values()].sort((a, b) => b.count - a.count);

  const payload = { commits, contributors };
  await redis.set(cacheKey, JSON.stringify(payload));

  return NextResponse.json(payload, { headers: { "X-Cache": "miss" } });
}
