import { prisma } from "@/lib/prisma";
import type { DigestBody } from "@/lib/digest";

export type DigestCard = {
  repoId: string;
  owner: string;
  name: string;
  status: "pending" | "ready" | "failed" | "empty";
  windowStart: Date;
  windowEnd: Date;
  commitCount: number;
  error: string | null;
  body: DigestBody | null;
};

/** The window R1 always renders: the trailing 24h, snapped to the hour so the same window is stable across a session (and dedupes in the queue). */
export function currentDigestWindow(now = new Date()): { windowStart: Date; windowEnd: Date } {
  const windowEnd = new Date(now);
  windowEnd.setMinutes(0, 0, 0);
  const windowStart = new Date(windowEnd.getTime() - 24 * 60 * 60 * 1000);
  return { windowStart, windowEnd };
}

/**
 * Latest digest per AI-enabled repo the user has access to. Reads only —
 * generation happens in the worker, never in a page render (ROADMAP.md's
 * "no LLM call in a request path" rule).
 */
export async function getDigestsForUser(userId: string): Promise<DigestCard[]> {
  const access = await prisma.repoAccess.findMany({
    where: { userId, repo: { aiEnabled: true, archivedAt: null } },
    select: { repo: { select: { id: true, owner: true, name: true } } },
  });
  if (access.length === 0) return [];

  const repoIds = access.map((a) => a.repo.id);
  const { windowStart, windowEnd } = currentDigestWindow();

  const digests = await prisma.digest.findMany({
    where: { repoId: { in: repoIds }, windowStart, windowEnd },
    include: { insight: { select: { body: true } } },
  });
  const byRepo = new Map(digests.map((d) => [d.repoId, d]));

  return access.map(({ repo }) => {
    const d = byRepo.get(repo.id);
    return {
      repoId: repo.id,
      owner: repo.owner,
      name: repo.name,
      // No row yet means nobody has asked for this window — surfaced as
      // "pending" so the card reads as "not generated yet", with the
      // Generate button as the call to action.
      status: d?.status ?? "pending",
      windowStart,
      windowEnd,
      commitCount: d?.commitCount ?? 0,
      error: d?.error ?? null,
      body: (d?.insight?.body as DigestBody | undefined) ?? null,
    };
  });
}
