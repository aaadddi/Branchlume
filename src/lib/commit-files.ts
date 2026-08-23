// Per-commit file paths: writing them, and the co-change query they exist for.
//
// The whole design constraint is stated on the CommitFile model — file lists
// are never fetched for their own sake, only captured when something else
// already paid for them. Everything here is either a write of data already in
// hand, or a read over what has accumulated.
//
// Relative .ts imports, not @/ aliases: reachable from the standalone worker.
import { prisma } from "./prisma.ts";

export type CommitFileInput = {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
};

/**
 * Records a commit's file list. Idempotent and cheap to call from anywhere a
 * list is already loaded — `skipDuplicates` means re-recording the same commit
 * is a no-op rather than a conflict, which matters because several unrelated
 * paths (the chips route, an explanation, the backfill) can all reach the same
 * commit.
 */
export async function persistCommitFiles(
  repoId: string,
  sha: string,
  files: CommitFileInput[]
): Promise<void> {
  if (files.length === 0) return;
  await prisma.commitFile.createMany({
    data: files.map((f) => ({
      repoId,
      sha,
      path: f.filename,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
    })),
    skipDuplicates: true,
  });
}

/** Whether this commit's files are already recorded — lets callers skip work rather than re-derive it. */
export async function hasCommitFiles(repoId: string, sha: string): Promise<boolean> {
  const row = await prisma.commitFile.findFirst({ where: { repoId, sha }, select: { id: true } });
  return row !== null;
}

/**
 * Of a commit's files, the ones that actually say something about it.
 *
 * A lockfile, a generated client, or a schema touched by most commits links a
 * change to half the repository, which is the stop-word problem: the most
 * common terms carry the least information. Left unfiltered, the why-chain for
 * a Docker/CI commit filled up with dashboard and launch-readiness commits
 * whose only connection was `package-lock.json`, and the model — correctly —
 * said the evidence explained nothing.
 *
 * Frequency-based rather than a hardcoded deny-list, so it adapts per
 * repository: a project where everyone edits one config file gets that file
 * filtered without anyone naming it.
 */
export async function distinctivePaths(repoId: string, paths: string[], max = 5): Promise<string[]> {
  if (paths.length <= 1) return paths;

  const totalCommits = (
    await prisma.commitFile.findMany({ where: { repoId }, select: { sha: true }, distinct: ["sha"] })
  ).length;
  if (totalCommits === 0) return paths;

  const counts = await prisma.commitFile.groupBy({
    by: ["path"],
    where: { repoId, path: { in: paths } },
    _count: { sha: true },
  });

  const byPath = new Map(counts.map((c) => [c.path, c._count.sha]));
  const ranked = [...paths].sort((a, b) => (byPath.get(a) ?? 0) - (byPath.get(b) ?? 0));

  // Anything in more than a third of all commits is treated as ambient rather
  // than meaningful. Falls back to the rarest few if that would leave nothing —
  // a commit that touches only common files still deserves an answer.
  const ceiling = Math.max(2, Math.ceil(totalCommits / 3));
  const distinctive = ranked.filter((p) => (byPath.get(p) ?? 0) <= ceiling);
  return (distinctive.length > 0 ? distinctive : ranked).slice(0, max);
}

export type CoupledFile = {
  path: string;
  /** Commits that touched this path AND one of the seed paths. */
  together: number;
  /** Commits that touched any seed path at all — the denominator, so "7 of 12" is readable as a rate. */
  outOf: number;
  /** True when this file is coupled to the change but was NOT touched by it. The interesting case. */
  missing: boolean;
};

/**
 * Files that have historically changed alongside these ones.
 *
 * This is deliberately NOT an import graph. A real dependency graph needs the
 * repository cloned and parsed per language; what this measures is what the
 * history actually shows — "these files keep changing together" — which is a
 * fact rather than an inference, costs nothing, and in practice catches
 * couplings a static graph misses (a schema and the fixture that mirrors it
 * have no import edge between them).
 *
 * The UI must present it as history, never as analysis. See AI-FEATURES.md §3.1.
 */
export async function coupledFiles(
  repoId: string,
  seedPaths: string[],
  limit = 6
): Promise<CoupledFile[]> {
  if (seedPaths.length === 0) return [];

  // One query, two facts: how often each other path co-occurred, and how many
  // commits touched the seed set at all. Raw SQL because Prisma cannot express
  // a self-join on the same table, and this is the query the [repoId, path]
  // index exists to serve.
  const rows = await prisma.$queryRaw<Array<{ path: string; together: bigint; out_of: bigint }>>`
    WITH seed_commits AS (
      SELECT DISTINCT sha
      FROM commit_files
      WHERE repo_id = ${repoId} AND path = ANY(${seedPaths})
    )
    SELECT
      cf.path,
      COUNT(DISTINCT cf.sha) AS together,
      (SELECT COUNT(*) FROM seed_commits) AS out_of
    FROM commit_files cf
    JOIN seed_commits sc ON sc.sha = cf.sha
    WHERE cf.repo_id = ${repoId} AND NOT (cf.path = ANY(${seedPaths}))
    GROUP BY cf.path
    ORDER BY together DESC, cf.path ASC
    LIMIT ${limit}
  `;

  const seeds = new Set(seedPaths);
  return rows.map((r) => ({
    path: r.path,
    together: Number(r.together),
    outOf: Number(r.out_of),
    // Every row here is by definition not in the seed set (the query excludes
    // them), so all of these are files the change did NOT touch. Kept as an
    // explicit field because the UI's whole point is drawing attention to it.
    missing: !seeds.has(r.path),
  }));
}

/**
 * Fills in file lists for synced commits that don't have them yet, a few per
 * call.
 *
 * The budget is the whole point. One GET /commits/{sha} per commit is exactly
 * the unbounded per-commit cost the change-chips route refuses to pay at sync
 * time, so this pays it in small instalments instead: a repo's history fills in
 * over a number of syncs rather than in one burst, and a repo nobody has synced
 * recently never pays at all. Results are cached forever by getCommitDetail, so
 * a commit is fetched at most once ever.
 */
export async function backfillCommitFiles(
  repoId: string,
  fetchDetail: (sha: string) => Promise<{ files: CommitFileInput[] }>,
  budget = 20
): Promise<number> {
  // Newest first: recent history is what the coupling query is asked about,
  // and a repo whose backfill never finishes should still answer well for the
  // commits people are actually looking at.
  const candidates = await prisma.event.findMany({
    where: { repoId, type: { in: ["commit", "merge"] }, sha: { not: null } },
    orderBy: { timestamp: "desc" },
    select: { sha: true },
    take: budget * 4,
  });

  const shas = candidates.map((c) => c.sha).filter((s): s is string => Boolean(s));
  if (shas.length === 0) return 0;

  const known = new Set(
    (
      await prisma.commitFile.findMany({
        where: { repoId, sha: { in: shas } },
        select: { sha: true },
        distinct: ["sha"],
      })
    ).map((r) => r.sha)
  );

  let done = 0;
  for (const sha of shas) {
    if (done >= budget) break;
    if (known.has(sha)) continue;
    try {
      const detail = await fetchDetail(sha);
      await persistCommitFiles(repoId, sha, detail.files);
      done++;
    } catch {
      // A single unreachable commit (force-pushed away, or a permissions edge)
      // must not stop the rest of the batch — it simply gets retried next tick.
    }
  }
  return done;
}

/**
 * The area a path belongs to: two segments deep where that is meaningful, one
 * otherwise. `src/auth/session.ts` is "src/auth" rather than the useless "src",
 * while `Dockerfile` stays whole.
 *
 * Lives here rather than beside either caller because "unusual changes" and
 * "who wrote this" must bucket paths identically — two definitions of an area
 * would let the same commit be reported in different places under different
 * names.
 */
export function areaOf(path: string): string {
  const parts = path.split("/");
  if (parts.length <= 2) return parts[0];
  return `${parts[0]}/${parts[1]}`;
}

const TEST_PATH = /\.(test|spec)\.(ts|tsx|js|jsx|py|rb|go)$|(^|\/)(__tests__|tests?)\//i;

export function isTestPath(path: string): boolean {
  return TEST_PATH.test(path);
}

/**
 * The path-aware version of risk-signals' large-diff-no-tests rule
 * (AI-FEATURES.md feature 11): not "this diff is big and has no tests" but
 * "these specific areas changed and their tests didn't".
 *
 * Returns null when there is nothing worth saying — which is most of the time,
 * and is the point. Wording is fixed here rather than left to a model: this
 * must always read as "worth reviewing", never as an accusation of a bug.
 */
export function testGap(
  changedPaths: string[],
  coupled: CoupledFile[]
): { productionFiles: number; untouchedTests: string[] } | null {
  if (changedPaths.some(isTestPath)) return null;

  const productionFiles = changedPaths.filter((p) => !isTestPath(p)).length;
  if (productionFiles === 0) return null;

  // Only tests this change is historically coupled to. A repo-wide "you have
  // tests somewhere" observation would be noise on every single commit.
  const untouchedTests = coupled.filter((c) => isTestPath(c.path)).map((c) => c.path);
  if (untouchedTests.length === 0) return null;

  return { productionFiles, untouchedTests };
}
