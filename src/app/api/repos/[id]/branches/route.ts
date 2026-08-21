import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { getBranchWindow, getAvatarsFor, isBranchFilter } from "@/lib/timeline-branches";

/**
 * One window of the repo's branches for the timeline, plus the avatars that
 * window needs. The page server-renders only the first window; every step of
 * the up/down control past what's already loaded comes through here, so a
 * repo with hundreds of branches never ships them all to the browser.
 */

/** Bounded so a hand-edited `limit` can't ask for the whole table in one request. */
const MAX_LIMIT = 50;

export async function GET(request: NextRequest, ctx: RouteContext<"/api/repos/[id]/branches">) {
  const { id: repoId } = await ctx.params;

  const repo = await prisma.repo.findUnique({
    where: { id: repoId },
    select: { id: true, isPrivate: true },
  });
  if (!repo) return NextResponse.json({ error: "not found" }, { status: 404 });

  const session = await auth();
  if (!(await userCanReadRepo(repo, session?.user?.id ?? null))) {
    // Same 404 as a missing repo — a private repo shouldn't be distinguishable
    // from one that doesn't exist.
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const sp = request.nextUrl.searchParams;
  const offset = Math.max(0, Number(sp.get("offset") ?? 0) || 0);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(sp.get("limit") ?? 5) || 5));
  const filterParam = sp.get("filter");
  const filter = isBranchFilter(filterParam) ? filterParam : "all";
  const query = sp.get("q") ?? "";

  const { branches, total } = await getBranchWindow({ repoId, offset, limit, filter, query });
  const avatars = await getAvatarsFor(repoId, branches);

  return NextResponse.json({ branches, total, avatars, offset });
}
