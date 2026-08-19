import { prisma } from "@/lib/prisma";
import { repoSyncStatus } from "@/lib/repos";

const STALE_DAYS = 14;

export type SyncHealthRepo = {
  repoId: string;
  owner: string;
  name: string;
  status: "failed" | "syncing" | "pending";
  lastSyncError: string | null;
};

/**
 * Sync Health widget's data — repos that are anything other than cleanly
 * synced right now. Archived repos are excluded: they'll never resolve
 * (sync is paused on purpose), so surfacing them here would just be noise
 * a user can't act on from this widget.
 */
export async function getSyncHealthForUser(userId: string): Promise<SyncHealthRepo[]> {
  const access = await prisma.repoAccess.findMany({
    where: { userId, repo: { archivedAt: null } },
    select: {
      repo: {
        select: {
          id: true,
          owner: true,
          name: true,
          lastSyncedAt: true,
          lastSyncedCursor: true,
          lastSyncFailedAt: true,
          lastSyncError: true,
        },
      },
    },
  });

  return access
    .map(({ repo }) => ({ repo, status: repoSyncStatus(repo) }))
    .filter((r): r is typeof r & { status: "failed" | "syncing" | "pending" } => r.status !== "synced")
    .map(({ repo, status }) => ({
      repoId: repo.id,
      owner: repo.owner,
      name: repo.name,
      status,
      lastSyncError: status === "failed" ? repo.lastSyncError : null,
    }));
}

export type StaleBranch = {
  repoId: string;
  owner: string;
  name: string;
  branchName: string;
  lastActivity: Date;
};

/**
 * Stale Branches widget's data — open (unmerged) branches with no recent
 * activity. "Activity" prefers the matching open PullRequest's updatedAt
 * (GitHub bumps that on any commit, comment, or label change, not just the
 * branch's creation) over Branch.createdAt, which only reflects when the PR
 * was first opened — a branch opened a month ago with a commit yesterday
 * shouldn't read as stale.
 */
export async function getStaleBranchesForUser(userId: string, staleDays = STALE_DAYS): Promise<StaleBranch[]> {
  const access = await prisma.repoAccess.findMany({
    where: { userId, repo: { archivedAt: null } },
    select: { repo: { select: { id: true, owner: true, name: true } } },
  });
  const repoById = new Map(access.map((a) => [a.repo.id, a.repo]));
  const repoIds = [...repoById.keys()];
  if (repoIds.length === 0) return [];

  const [branches, openPRs] = await Promise.all([
    prisma.branch.findMany({
      where: { repoId: { in: repoIds }, mergedAt: null },
      select: { repoId: true, name: true, createdAt: true },
    }),
    prisma.pullRequest.findMany({
      where: { repoId: { in: repoIds }, state: "open" },
      select: { repoId: true, headRefName: true, updatedAt: true },
    }),
  ]);

  const prUpdatedAt = new Map(openPRs.map((pr) => [`${pr.repoId}|${pr.headRefName}`, pr.updatedAt]));
  const cutoffMs = Date.now() - staleDays * 24 * 60 * 60 * 1000;

  return branches
    .map((b) => ({ b, lastActivity: prUpdatedAt.get(`${b.repoId}|${b.name}`) ?? b.createdAt }))
    .filter(({ lastActivity }) => lastActivity.getTime() < cutoffMs)
    .map(({ b, lastActivity }) => {
      const repo = repoById.get(b.repoId)!;
      return { repoId: repo.id, owner: repo.owner, name: repo.name, branchName: b.name, lastActivity };
    })
    .sort((a, b) => a.lastActivity.getTime() - b.lastActivity.getTime());
}

export type StaleIssue = {
  repoId: string;
  owner: string;
  name: string;
  number: number;
  title: string;
  lastActivity: Date;
};

/**
 * Stale Issues widget's data — open issues with no recent activity.
 * Issue.updatedAt is GitHub's own field, already bumped on any comment,
 * label, or assignee change, so unlike branches there's no separate
 * "activity" source to prefer — the row's own updatedAt is it.
 */
export async function getStaleIssuesForUser(userId: string, staleDays = STALE_DAYS): Promise<StaleIssue[]> {
  const access = await prisma.repoAccess.findMany({
    where: { userId, repo: { archivedAt: null } },
    select: { repo: { select: { id: true, owner: true, name: true } } },
  });
  const repoById = new Map(access.map((a) => [a.repo.id, a.repo]));
  const repoIds = [...repoById.keys()];
  if (repoIds.length === 0) return [];

  const cutoff = new Date(Date.now() - staleDays * 24 * 60 * 60 * 1000);
  const issues = await prisma.issue.findMany({
    where: { repoId: { in: repoIds }, state: "open", updatedAt: { lt: cutoff } },
    select: { repoId: true, number: true, title: true, updatedAt: true },
    orderBy: { updatedAt: "asc" },
  });

  return issues.map((issue) => {
    const repo = repoById.get(issue.repoId)!;
    return {
      repoId: repo.id,
      owner: repo.owner,
      name: repo.name,
      number: issue.number,
      title: issue.title,
      lastActivity: issue.updatedAt,
    };
  });
}
