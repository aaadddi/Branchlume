import { prisma } from "./prisma.ts";
import type { TimelineBranch } from "./timeline-rows.ts";

/**
 * The timeline's branch window, shared by the page's first render and the
 * endpoint that loads later pages, so both can't drift on ordering, filtering
 * or shape. A repo can have hundreds of branches and the view shows five at a
 * time — sending them all so the client could slice locally is exactly the
 * payload this exists to avoid.
 */

export type BranchFilter = "all" | "open" | "merged";

export const isBranchFilter = (v: string | null | undefined): v is BranchFilter =>
  v === "all" || v === "open" || v === "merged";

/** Serialized for the client — Dates become ISO strings over the wire. */
export type TimelineBranchDTO = Omit<TimelineBranch, "createdAt" | "mergedAt"> & {
  createdAt: string;
  mergedAt: string | null;
};

export type BranchWindow = { branches: TimelineBranchDTO[]; total: number };

function whereFor(repoId: string, filter: BranchFilter, query: string) {
  const q = query.trim();
  return {
    repoId,
    ...(filter === "open" ? { mergedAt: null } : filter === "merged" ? { NOT: { mergedAt: null } } : {}),
    ...(q ? { name: { contains: q, mode: "insensitive" as const } } : {}),
  };
}

/**
 * One page of branches, most recently active first.
 *
 * Ordered by the materialized lastActivityAt rather than
 * COALESCE(merged_at, created_at) computed per row: an expression can't be
 * ordered on through Prisma and couldn't use an index, and an offset query
 * that re-sorts the whole table per page is exactly what breaks on the repos
 * this is meant to serve. Tie-broken by name so paging can't show the same
 * branch twice or skip one when timestamps collide.
 */
export async function getBranchWindow({
  repoId,
  offset = 0,
  limit = 5,
  filter = "all",
  query = "",
}: {
  repoId: string;
  offset?: number;
  limit?: number;
  filter?: BranchFilter;
  query?: string;
}): Promise<BranchWindow> {
  const where = whereFor(repoId, filter, query);

  const [rows, total] = await Promise.all([
    prisma.branch.findMany({
      where,
      orderBy: [{ lastActivityAt: "desc" }, { name: "asc" }],
      skip: offset,
      take: limit,
      select: {
        name: true,
        baseSha: true,
        headSha: true,
        createdAt: true,
        mergedAt: true,
        commitCount: true,
        uniqueAuthors: true,
        contributorLogins: true,
        significanceScore: true,
        colorIndex: true,
        baseRefName: true,
      },
    }),
    prisma.branch.count({ where }),
  ]);

  // PRs for just this page, not the whole repo — matched by head ref name,
  // keeping the most recently updated when a branch name has been reused.
  const prs = rows.length
    ? await prisma.pullRequest.findMany({
        where: { repoId, headRefName: { in: rows.map((r) => r.name) } },
        select: {
          number: true,
          title: true,
          authorLogin: true,
          headRefName: true,
          updatedAt: true,
          checkStatus: true,
          reviewDecision: true,
          additions: true,
          deletions: true,
          changedFiles: true,
          labels: true,
          mergedByLogin: true,
          reviewers: true,
        },
      })
    : [];

  const prByBranch = new Map<string, (typeof prs)[number]>();
  for (const pr of prs) {
    const existing = prByBranch.get(pr.headRefName);
    if (!existing || pr.updatedAt > existing.updatedAt) prByBranch.set(pr.headRefName, pr);
  }

  const branches: TimelineBranchDTO[] = rows.map((b) => {
    const pr = prByBranch.get(b.name);
    return {
      name: b.name,
      baseSha: b.baseSha,
      headSha: b.headSha,
      createdAt: b.createdAt.toISOString(),
      mergedAt: b.mergedAt ? b.mergedAt.toISOString() : null,
      commitCount: b.commitCount,
      uniqueAuthors: b.uniqueAuthors,
      contributorLogins: b.contributorLogins,
      significanceScore: b.significanceScore,
      colorIndex: b.colorIndex,
      baseRefName: b.baseRefName,
      prNumber: pr?.number ?? null,
      prTitle: pr?.title ?? null,
      prAuthorLogin: pr?.authorLogin ?? null,
      changedFiles: pr?.changedFiles ?? null,
      additions: pr?.additions ?? null,
      deletions: pr?.deletions ?? null,
      labels: pr?.labels ?? [],
      checkStatus: pr?.checkStatus ?? null,
      reviewDecision: pr?.reviewDecision ?? null,
      mergedByLogin: pr?.mergedByLogin ?? null,
      reviewers: pr?.reviewers ?? [],
    };
  });

  return { branches, total };
}

/** Avatar URLs for the logins on a page of branches — the faces on each card. */
export async function getAvatarsFor(repoId: string, branches: TimelineBranchDTO[]) {
  const logins = [...new Set(branches.flatMap((b) => b.contributorLogins))];
  if (logins.length === 0) return {};
  const authors = await prisma.author.findMany({
    where: { repoId, login: { in: logins } },
    select: { login: true, avatarUrl: true },
  });
  const out: Record<string, string | null> = {};
  for (const a of authors) if (a.login) out[a.login] = a.avatarUrl;
  return out;
}
