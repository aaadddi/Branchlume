/**
 * One-time backfill for agent attribution on commits synced before it existed.
 *
 * Needed because insertEvents uses createMany({ skipDuplicates: true }) for
 * bulk-insert speed — a normal resync therefore never *updates* an existing
 * row, so already-synced commits would keep authorKind = null forever. Rather
 * than making every sync pay for per-row upserts, this walks the history once
 * and fills them in.
 *
 * Re-fetches from GitHub because the signal itself was never stored: the
 * `Co-Authored-By` trailer lives in the commit body, and only the headline
 * was synced. Safe to re-run — it only writes rows that are still
 * unclassified, so a second run is close to a no-op.
 *
 * Usage: node --env-file=.env scripts/backfill-attribution.ts
 */
import { assertRequiredEnv } from "../src/lib/env-check.ts";
import { prisma } from "../src/lib/prisma.ts";
import { getOctokit, fetchCommitHistoryPage } from "../src/lib/github-sync.ts";
import { resolveSyncToken } from "../src/lib/user-github.ts";
import { classifyCommit } from "../src/lib/agent-attribution.ts";

assertRequiredEnv();

const repos = await prisma.repo.findMany();

for (const repo of repos) {
  const pending = await prisma.event.count({
    where: { repoId: repo.id, type: "commit", authorKind: null },
  });
  if (pending === 0) {
    console.log(`[backfill] ${repo.owner}/${repo.name}: nothing to do`);
    continue;
  }

  const token = await resolveSyncToken(repo);
  if (!token) {
    console.warn(`[backfill] ${repo.owner}/${repo.name}: no usable token, skipping`);
    continue;
  }

  const octokit = getOctokit(token);
  let after: string | null = null;
  let updated = 0;
  let scanned = 0;

  // Full history walk from the start, not `since` — the point is to reach
  // commits that are already in the database.
  for (;;) {
    const page = await fetchCommitHistoryPage(octokit, repo.owner, repo.name, { after, since: null });
    if (!page) break;

    for (const e of page.events) {
      if (e.type !== "commit" || !e.sha) continue;
      scanned++;
      const { authorKind, agentName } = classifyCommit(e);
      const res = await prisma.event.updateMany({
        // Only unclassified rows: keeps re-runs cheap and means a manual
        // correction is never silently overwritten.
        where: { repoId: repo.id, sha: e.sha, type: "commit", authorKind: null },
        data: { authorKind, agentName, messageBody: e.messageBody ?? null, committerLogin: e.committerLogin ?? null },
      });
      updated += res.count;
    }

    if (!page.hasNextPage) break;
    after = page.endCursor;
  }

  console.log(`[backfill] ${repo.owner}/${repo.name}: scanned ${scanned}, updated ${updated} (${pending} were pending)`);
}

const summary = await prisma.event.groupBy({
  by: ["authorKind"],
  where: { type: "commit" },
  _count: { _all: true },
});
console.log("\n[backfill] commit attribution totals:");
for (const row of summary) console.log(`  ${row.authorKind ?? "unclassified"}: ${row._count._all}`);

await prisma.$disconnect();
