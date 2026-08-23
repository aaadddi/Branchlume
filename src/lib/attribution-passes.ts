// The cadence pass over already-ingested commits.
//
// classifyCommit runs per commit at ingest and can only report what that commit
// says about itself. Cadence is a property of a SEQUENCE, so it cannot be
// decided until the neighbours exist — which is why this is a separate pass
// after insertEvents rather than a branch inside it.
//
// Relative .ts imports, not @/ aliases: reachable from the standalone worker.
import { prisma } from "./prisma.ts";
import { detectAgentBursts } from "./agent-attribution.ts";

/** How far back a pass looks. Bounded so a sync does not re-walk all history every tick. */
const LOOKBACK_DAYS = 60;

/**
 * Marks human-classified commits that sit inside an agent-shaped burst.
 *
 * Only ever promotes `human` -> `agent/inferred`, and only for commits with no
 * confidence recorded yet. A verified classification is never touched: stated
 * evidence outranks cadence, always, and a pass that could overwrite a trailer
 * would make the verified tier meaningless.
 */
export async function markInferredAgentCommits(repoId: string): Promise<number> {
  const since = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);

  const commits = await prisma.event.findMany({
    where: { repoId, type: "commit", timestamp: { gte: since } },
    select: { sha: true, authorLogin: true, timestamp: true, authorKind: true },
  });

  const burst = detectAgentBursts(
    commits.filter((c): c is typeof c & { sha: string } => Boolean(c.sha))
  );
  if (burst.size === 0) return 0;

  const { count } = await prisma.event.updateMany({
    where: {
      repoId,
      type: "commit",
      sha: { in: [...burst] },
      authorKind: "human",
      attributionConfidence: null,
    },
    data: { authorKind: "agent", attributionConfidence: "inferred" },
  });
  return count;
}
