// Unusually large changes (AI-FEATURES.md feature 10).
//
// Deterministic end to end — no model, no tokens, no button. "Unusual" is only
// meaningful relative to a baseline, and the baseline is this repository's own
// history: 83 files is enormous in a repo that normally moves 5 and unremarkable
// in one that normally moves 90. A fixed threshold would be wrong in both.
//
// The plan (AI-FEATURES.md) had a model write the "most of the change is in
// src/auth" line. It doesn't need one: grouping the changed paths by top-level
// area is arithmetic, it is checkable against the file list, and it costs
// nothing — which also keeps the whole widget free on every plan.
import { prisma } from "@/lib/prisma";

/**
 * Below this many merged PRs a median is not a baseline, it is a coincidence.
 * A repo with three PRs would flag its largest as "unusual" every time.
 */
const MIN_BASELINE_PRS = 8;

/** How many times the median a change must be before it is worth interrupting anyone. */
const RATIO_THRESHOLD = 3;

/**
 * Only recent work is flagged, though the baseline is computed from ALL of it.
 *
 * The two windows are deliberately different. A median wants as much history as
 * it can get — more data, better baseline — but "unusual changes" on a
 * dashboard means "something odd just landed", and a PR from four months ago is
 * not something anyone can act on. Without this the widget silently became a
 * list of the biggest PRs ever merged, which is a different and much less
 * useful feature.
 */
const RECENT_DAYS = 30;

export type Anomaly = {
  repoId: string;
  owner: string;
  name: string;
  prNumber: number;
  title: string;
  mergedAt: Date | null;
  changedFiles: number;
  medianFiles: number;
  ratio: number;
  /** Top-level areas the change concentrates in, largest first — computed, not inferred. */
  areas: Array<{ area: string; files: number }>;
};

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * The area a path belongs to: two segments deep where that is meaningful, one
 * otherwise. `src/auth/session.ts` is "src/auth" rather than the useless "src",
 * while `Dockerfile` stays whole.
 */
function areaOf(path: string): string {
  const parts = path.split("/");
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0];
  return `${parts[0]}/${parts[1]}`;
}

/**
 * Unusually large merged PRs across the given repos, most recent first.
 *
 * Reads PullRequest.changedFiles, which sync already stores — so detection
 * costs one query and no GitHub calls. The area breakdown needs per-file paths
 * and therefore only appears once CommitFile has caught up with that PR's merge
 * commit; its absence degrades the card rather than hiding it.
 */
export async function detectAnomalies(repoIds: string[], limit = 5): Promise<Anomaly[]> {
  if (repoIds.length === 0) return [];

  const prs = await prisma.pullRequest.findMany({
    where: { repoId: { in: repoIds }, state: "merged" },
    select: {
      repoId: true,
      number: true,
      title: true,
      mergedAt: true,
      changedFiles: true,
      repo: { select: { owner: true, name: true } },
    },
    orderBy: { mergedAt: "desc" },
  });

  // Per repo, not pooled: a monorepo and a small library in the same account
  // have nothing to say about each other's normal.
  const byRepo = new Map<string, typeof prs>();
  for (const pr of prs) byRepo.set(pr.repoId, [...(byRepo.get(pr.repoId) ?? []), pr]);

  const flagged: Anomaly[] = [];
  for (const [repoId, repoPrs] of byRepo) {
    if (repoPrs.length < MIN_BASELINE_PRS) continue;

    // Baseline over the repo's whole history, not just the recent window.
    const medianFiles = median(repoPrs.map((p) => p.changedFiles).filter((n) => n > 0));
    if (medianFiles <= 0) continue;

    const cutoff = new Date(Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000);
    for (const pr of repoPrs) {
      if (!pr.mergedAt || pr.mergedAt < cutoff) continue;
      const ratio = pr.changedFiles / medianFiles;
      if (ratio < RATIO_THRESHOLD) continue;
      flagged.push({
        repoId,
        owner: pr.repo.owner,
        name: pr.repo.name,
        prNumber: pr.number,
        title: pr.title,
        mergedAt: pr.mergedAt,
        changedFiles: pr.changedFiles,
        medianFiles,
        ratio: Math.round(ratio * 10) / 10,
        areas: [],
      });
    }
  }

  flagged.sort((a, b) => (b.mergedAt?.getTime() ?? 0) - (a.mergedAt?.getTime() ?? 0));
  const top = flagged.slice(0, limit);
  if (top.length === 0) return top;

  // The merge commit's file list is the PR's file list, so the areas come from
  // CommitFile with no extra fetching. Matched by the merge message because
  // that is the only place a PR number and a sha appear together.
  const mergeEvents = await prisma.event.findMany({
    where: { repoId: { in: top.map((a) => a.repoId) }, type: "merge" },
    select: { repoId: true, sha: true, messageSummary: true },
  });

  for (const anomaly of top) {
    const merge = mergeEvents.find(
      (e) =>
        e.repoId === anomaly.repoId &&
        e.messageSummary?.includes(`Merge pull request #${anomaly.prNumber} `)
    );
    if (!merge?.sha) continue;

    const files = await prisma.commitFile.findMany({
      where: { repoId: anomaly.repoId, sha: merge.sha },
      select: { path: true },
    });
    if (files.length === 0) continue;

    const counts = new Map<string, number>();
    for (const f of files) counts.set(areaOf(f.path), (counts.get(areaOf(f.path)) ?? 0) + 1);
    anomaly.areas = [...counts.entries()]
      .map(([area, n]) => ({ area, files: n }))
      .sort((a, b) => b.files - a.files)
      .slice(0, 3);
  }

  return top;
}
