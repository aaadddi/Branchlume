import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { coupledFiles, distinctivePaths, testGap, type CoupledFile } from "@/lib/commit-files";

/**
 * Historically coupled files for one commit (AI-FEATURES.md feature 3).
 *
 * No POST, and no model. Every number here is counted from the repository's own
 * history, so there is nothing to generate, nothing to meter, and no reason to
 * make the reader press a button — it is as free as the risk flags beside it.
 * Available on every plan for exactly that reason.
 */

export type ConnectedResponse = {
  changed: string[];
  coupled: CoupledFile[];
  testGap: { productionFiles: number; untouchedTests: string[] } | null;
  /** True when this commit's file list hasn't been recorded yet — different from "nothing is coupled". */
  pending: boolean;
};

export async function GET(_request: NextRequest, ctx: RouteContext<"/api/repos/[id]/commits/[sha]/connected">) {
  const { id: repoId, sha } = await ctx.params;

  const repo = await prisma.repo.findUnique({
    where: { id: repoId },
    select: { id: true, isPrivate: true },
  });
  if (!repo) return NextResponse.json({ error: "not found" }, { status: 404 });

  const session = await auth();
  if (!(await userCanReadRepo(repo, session?.user?.id ?? null))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    return NextResponse.json({ error: "not a commit sha" }, { status: 400 });
  }

  const changed = (
    await prisma.commitFile.findMany({ where: { repoId, sha }, select: { path: true }, orderBy: { path: "asc" } })
  ).map((f) => f.path);

  // Distinguished from "nothing is coupled" on purpose: an empty answer because
  // the data hasn't arrived yet is a completely different statement from an
  // empty answer because this file genuinely travels alone, and conflating them
  // would teach the reader to distrust the feature.
  if (changed.length === 0) {
    return NextResponse.json({ changed: [], coupled: [], testGap: null, pending: true } satisfies ConnectedResponse);
  }

  // Seeded by the distinctive files only, for the same reason the why-chain is:
  // a lockfile couples a change to everything, which is true and useless.
  const coupled = await coupledFiles(repoId, await distinctivePaths(repoId, changed));
  return NextResponse.json({
    changed,
    coupled,
    testGap: testGap(changed, coupled),
    pending: false,
  } satisfies ConnectedResponse);
}
