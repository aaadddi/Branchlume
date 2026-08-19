import { prisma } from "@/lib/prisma";
import { digestWindow, type DigestBody, type DigestPeriod, type RiskFlag } from "@/lib/digest";

export type DigestCard = {
  repoId: string;
  owner: string;
  name: string;
  period: DigestPeriod;
  /** Set for a per-branch digest (see getBranchDigest); undefined for the repo-wide "while you were away" card. */
  branch?: string;
  status: "pending" | "ready" | "failed" | "empty";
  windowStart: Date;
  windowEnd: Date;
  commitCount: number;
  error: string | null;
  body: DigestBody | null;
  riskFlags: RiskFlag[];
};

/**
 * Latest digest per AI-enabled repo the user has access to. Reads only —
 * generation happens in the worker, never in a page render (ROADMAP.md's
 * "no LLM call in a request path" rule).
 */
export async function getDigestsForUser(userId: string, period: DigestPeriod = "24h"): Promise<DigestCard[]> {
  const access = await prisma.repoAccess.findMany({
    where: { userId, repo: { aiEnabled: true, archivedAt: null } },
    select: { repo: { select: { id: true, owner: true, name: true } } },
  });
  if (access.length === 0) return [];

  const repoIds = access.map((a) => a.repo.id);
  const { windowStart, windowEnd } = digestWindow(period);

  const digests = await prisma.digest.findMany({
    // branch: "" — the repo-wide sentinel (see schema.prisma's Digest.branch
    // comment). Without this, a branch digest that happened to land on the
    // exact same windowStart/windowEnd would leak into this cross-repo card.
    where: { repoId: { in: repoIds }, branch: "", windowStart, windowEnd },
    include: { insight: { select: { body: true } } },
  });
  const byRepo = new Map(digests.map((d) => [d.repoId, d]));

  return access.map(({ repo }) => {
    const d = byRepo.get(repo.id);
    return {
      repoId: repo.id,
      owner: repo.owner,
      name: repo.name,
      period,
      // No row yet means nobody has asked for this window — surfaced as
      // "pending" so the card reads as "not generated yet", with the
      // Generate button as the call to action.
      status: d?.status ?? "pending",
      windowStart,
      windowEnd,
      commitCount: d?.commitCount ?? 0,
      error: d?.error ?? null,
      body: (d?.insight?.body as DigestBody | undefined) ?? null,
      riskFlags: (d?.riskFlags as RiskFlag[] | undefined) ?? [],
    };
  });
}

export type DigestableBranch = {
  name: string;
  isOpen: boolean;
  /** Whether a digest already exists for this branch's current head. */
  hasDigest: boolean;
};

/**
 * Branches this repo can offer in the picker: only ones with a materialized
 * base/head range (lib/branches.ts's upsertBranches — a branch with no PR
 * ever attached has no diverge/rejoin shape and, more to the point here, no
 * range to diff at all). Open branches first — those are the ones someone is
 * actually mid-way through and might want a "what's in this so far" read on.
 */
export async function getDigestableBranches(repoId: string): Promise<DigestableBranch[]> {
  const [branches, digestedNames] = await Promise.all([
    prisma.branch.findMany({
      where: { repoId, baseSha: { not: null }, headSha: { not: null } },
      orderBy: [{ mergedAt: { sort: "asc", nulls: "first" } }, { significanceScore: "desc" }],
      select: { name: true, mergedAt: true },
    }),
    // Cheap existence check, not a join to a specific head — a stale digest
    // (from before the branch's last push) still counts as "has one," the
    // picker isn't the place to litigate freshness. Regenerate handles that.
    prisma.digest.findMany({
      where: { repoId, branch: { not: "" }, status: "ready" },
      select: { branch: true },
      distinct: ["branch"],
    }),
  ]);
  const digested = new Set(digestedNames.map((d) => d.branch));
  return branches.map((b) => ({ name: b.name, isOpen: b.mergedAt === null, hasDigest: digested.has(b.name) }));
}

/** The most recent digest for one branch, regardless of window — a branch digest has no "current period" the way the repo-wide one does. */
export async function getBranchDigest(repoId: string, branchName: string): Promise<DigestCard | null> {
  const [repo, branch] = await Promise.all([
    prisma.repo.findUnique({ where: { id: repoId }, select: { owner: true, name: true } }),
    prisma.branch.findUnique({ where: { repoId_name: { repoId, name: branchName } } }),
  ]);
  if (!repo || !branch) return null;

  const d = await prisma.digest.findFirst({
    where: { repoId, branch: branchName },
    orderBy: { createdAt: "desc" },
    include: { insight: { select: { body: true } } },
  });

  return {
    repoId,
    owner: repo.owner,
    name: repo.name,
    period: "24h", // unused for branch cards — DigestWidget only reads it for the repo-wide label
    branch: branchName,
    status: d?.status ?? "pending",
    windowStart: d?.windowStart ?? branch.createdAt,
    windowEnd: d?.windowEnd ?? new Date(),
    commitCount: d?.commitCount ?? 0,
    error: d?.error ?? null,
    body: (d?.insight?.body as DigestBody | undefined) ?? null,
    riskFlags: (d?.riskFlags as RiskFlag[] | undefined) ?? [],
  };
}
