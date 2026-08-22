import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";

/**
 * A page of the default branch's commits for the timeline's side panel.
 *
 * Feature-branch commits are a different problem and go through
 * /branch-commits: they aren't in the Event table at all, and GitHub's
 * compare API hands back the branch's whole commit list in one response, so
 * there is nothing to page through server-side. These are ours, in Postgres,
 * and a repo's default branch has as many commits as it has — so they page.
 */

const MAX_LIMIT = 50;

export async function GET(request: NextRequest, ctx: RouteContext<"/api/repos/[id]/commits">) {
  const { id: repoId } = await ctx.params;

  const repo = await prisma.repo.findUnique({ where: { id: repoId }, select: { id: true, isPrivate: true } });
  if (!repo) return NextResponse.json({ error: "not found" }, { status: 404 });

  const session = await auth();
  if (!(await userCanReadRepo(repo, session?.user?.id ?? null))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const sp = request.nextUrl.searchParams;
  const offset = Math.max(0, Number(sp.get("offset") ?? 0) || 0);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(sp.get("limit") ?? 8) || 8));

  const where = { repoId, type: { in: ["commit" as const, "merge" as const] } };
  const [rows, total] = await Promise.all([
    prisma.event.findMany({
      where,
      orderBy: { timestamp: "desc" },
      skip: offset,
      take: limit,
      select: {
        sha: true,
        messageSummary: true,
        authorLogin: true,
        authorName: true,
        authorAvatarUrl: true,
        timestamp: true,
      },
    }),
    prisma.event.count({ where }),
  ]);

  return NextResponse.json({
    commits: rows.map((c) => ({
      sha: c.sha,
      messageSummary: c.messageSummary,
      authorLogin: c.authorLogin,
      authorName: c.authorName,
      authorAvatarUrl: c.authorAvatarUrl,
      timestamp: c.timestamp.toISOString(),
    })),
    total,
    offset,
  });
}
