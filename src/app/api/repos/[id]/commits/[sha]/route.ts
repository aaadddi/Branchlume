import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { resolveSyncToken } from "@/lib/user-github";
import { getCommitDetail } from "@/lib/commit-detail";

// backend_spec.md §6: lazy-loaded on click, fetched from GitHub on cache
// miss, cached indefinitely once fetched (commit data is immutable). Fetch +
// cache logic lives in lib/commit-detail.ts, shared with the change-chips
// batch route so a commit opened through either path warms the same entry.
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

  const token = await resolveSyncToken(repo, userId);
  const detail = await getCommitDetail(token, repo.owner, repo.name, sha);

  return NextResponse.json(detail);
}
