import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { triggerManualSync } from "@/lib/repos";

/** The dashboard's "Retry" affordance on a failed sync — same effect as the repo page's "⋮ Re-sync repo" action, exposed as a route since the dashboard's status widget is a client component with no bound server action to call. */
export async function POST(
  _request: Request,
  ctx: RouteContext<"/api/repos/[id]/resync">
) {
  const { id } = await ctx.params;
  const repo = await prisma.repo.findUnique({ where: { id }, select: { id: true, isPrivate: true } });
  if (!repo) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!userId || !(await userCanReadRepo(repo, userId))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const result = await triggerManualSync(id, userId);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 429 });
  }
  return NextResponse.json({ ok: true });
}
