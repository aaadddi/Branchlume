import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { repoSyncStatus } from "@/lib/repos";

/** Polled by the dashboard's repo cards and the repo detail page while a repo is still syncing in the background. */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/repos/[id]/status">
) {
  const { id } = await ctx.params;
  const repo = await prisma.repo.findUnique({
    where: { id },
    select: {
      id: true,
      isPrivate: true,
      lastSyncedAt: true,
      lastSyncedCursor: true,
      lastSyncFailedAt: true,
      lastSyncError: true,
    },
  });
  if (!repo) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const session = await auth();
  if (!(await userCanReadRepo(repo, session?.user?.id ?? null))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const status = repoSyncStatus(repo);
  return NextResponse.json({ status, error: status === "failed" ? repo.lastSyncError : null });
}
