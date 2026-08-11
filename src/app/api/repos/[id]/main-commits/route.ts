import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { Prisma } from "../../../../../generated/prisma/client.js";

// Unlike branch-commits (lazy-fetched from GitHub's compare API, capped at
// ~250), main's commit history is already fully ingested by the sync
// worker — this reads straight from our own events table, server-side
// paginated since a busy repo's main can run into the tens of thousands of
// commits.
const PAGE_SIZE = 20;

export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/repos/[id]/main-commits">
) {
  const { id: repoId } = await ctx.params;

  const repo = await prisma.repo.findUnique({ where: { id: repoId }, select: { id: true, isPrivate: true } });
  if (!repo) return NextResponse.json({ error: "repo not found" }, { status: 404 });
  const session = await auth();
  if (!(await userCanReadRepo(repo, session?.user?.id ?? null))) {
    return NextResponse.json({ error: "repo not found" }, { status: 404 });
  }

  const params = request.nextUrl.searchParams;
  const query = params.get("q")?.trim() ?? "";
  const author = params.get("author") ?? "";
  const page = Math.max(1, Number(params.get("page")) || 1);

  const where: Prisma.EventWhereInput = {
    repoId,
    type: { in: ["commit", "merge"] },
    ...(author ? { authorLogin: author } : {}),
    ...(query
      ? {
          OR: [
            { messageSummary: { contains: query, mode: "insensitive" } },
            { sha: { contains: query, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [commits, total, contributorGroups] = await Promise.all([
    prisma.event.findMany({
      where,
      orderBy: { timestamp: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: { sha: true, type: true, authorLogin: true, authorName: true, timestamp: true, messageSummary: true },
    }),
    prisma.event.count({ where }),
    // Contributor counts are over the whole history, not just this page —
    // one aggregate query, independent of pagination/filters above.
    prisma.event.groupBy({
      by: ["authorLogin"],
      where: { repoId, type: { in: ["commit", "merge"] }, authorLogin: { not: null } },
      _count: { _all: true },
      orderBy: { _count: { authorLogin: "desc" } },
      take: 50,
    }),
  ]);

  const authorLogins = contributorGroups.map((g) => g.authorLogin).filter((l): l is string => l !== null);
  const authorRows = await prisma.author.findMany({
    where: { repoId, login: { in: authorLogins } },
    select: { login: true, name: true },
  });
  const nameByLogin = new Map(authorRows.map((a) => [a.login, a.name]));

  return NextResponse.json({
    commits: commits.map((c) => ({
      sha: c.sha,
      type: c.type,
      author_login: c.authorLogin,
      author_name: c.authorName,
      timestamp: c.timestamp,
      message_summary: c.messageSummary,
    })),
    total,
    page,
    page_size: PAGE_SIZE,
    contributors: contributorGroups.map((g) => ({
      login: g.authorLogin,
      name: g.authorLogin ? (nameByLogin.get(g.authorLogin) ?? null) : null,
      count: g._count._all,
    })),
  });
}
