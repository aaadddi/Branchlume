import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { resolveSyncToken } from "@/lib/user-github";
import { getCommitDetail } from "@/lib/commit-detail";
import { aggregateChips } from "@/lib/change-chips";
import { persistCommitFiles } from "@/lib/commit-files";

/**
 * Change-chip badges and total lines changed for a page of commits, computed
 * on demand rather than at sync time. GitHub's cheap commit-history walk
 * (github-sync.ts) never carries per-file diffs — only the separate,
 * one-call-per-commit GET /commits/{sha} does — so backfilling this for a
 * repo's entire history at sync time would multiply sync cost by exactly the
 * kind of unbounded-per-commit call this app has already paid down once (see
 * AUTHOR_SAMPLE_SIZE in github-sync.ts). Computing it only for commits a
 * user actually scrolls to, cached forever via getCommitDetail's shared
 * Redis entry, keeps the cost proportional to what's actually viewed.
 *
 * Bounded to one page's worth of shas — see COMMITS_PAGE_SIZE in
 * lib/timeline-rows.ts, the only real caller.
 */
const MAX_SHAS = 20;

type CommitMeta = { chips: ReturnType<typeof aggregateChips>; additions: number; deletions: number };

export async function GET(request: NextRequest, ctx: RouteContext<"/api/repos/[id]/commits/chips">) {
  const { id: repoId } = await ctx.params;

  const repo = await prisma.repo.findUnique({
    where: { id: repoId },
    select: { id: true, owner: true, name: true, isPrivate: true, installationId: true },
  });
  if (!repo) return NextResponse.json({ error: "not found" }, { status: 404 });

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const shasParam = request.nextUrl.searchParams.get("shas") ?? "";
  const shas = [...new Set(shasParam.split(",").map((s) => s.trim()).filter(Boolean))].slice(0, MAX_SHAS);
  if (shas.length === 0) return NextResponse.json({ chips: {} });

  const token = await resolveSyncToken(repo, userId);

  const results = await Promise.allSettled(
    shas.map(async (sha) => {
      const detail = await getCommitDetail(token, repo.owner, repo.name, sha);
      // Opportunistic capture: this route already holds the file list, and
      // CommitFile exists precisely so nothing has to fetch one twice. Not
      // awaited into the response path — a write failure must not cost the
      // reader their chips.
      void persistCommitFiles(repo.id, sha, detail.files).catch(() => {});
      // Summed from the same per-file list the chips are classified from
      // (not GitHub's separate `stats` field, which some commit shapes —
      // e.g. certain merges — omit) so the two numbers can never disagree.
      const additions = detail.files.reduce((n, f) => n + f.additions, 0);
      const deletions = detail.files.reduce((n, f) => n + f.deletions, 0);
      return [sha, { chips: aggregateChips(detail.files), additions, deletions }] as const;
    })
  );

  const meta: Record<string, CommitMeta> = {};
  for (const r of results) {
    // One commit's GitHub call failing (rate limit, a since-force-pushed
    // sha) shouldn't blank out the rest of the page.
    if (r.status === "fulfilled") meta[r.value[0]] = r.value[1];
  }

  return NextResponse.json({ meta });
}
