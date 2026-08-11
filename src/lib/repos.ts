import { prisma } from "@/lib/prisma";
import { repoSyncQueue, REPO_SYNC_QUEUE } from "@/lib/queue";

export type RepoStatus = "synced" | "syncing" | "pending";

export type SyncedRepo = {
  repoId: string;
  owner: string;
  name: string;
  isPrivate: boolean;
  status: RepoStatus;
};

/** Shared with the dashboard's status-poll route so both read the same rule for what counts as "synced". */
export function repoSyncStatus(repo: { lastSyncedAt: Date | null; lastSyncedCursor: string | null }): RepoStatus {
  return repo.lastSyncedAt ? "synced" : repo.lastSyncedCursor ? "syncing" : "pending";
}

/** The dashboard's data source: repos this user has already synced, read entirely from the local DB — no GitHub call. */
export async function getSyncedReposForUser(userId: string): Promise<SyncedRepo[]> {
  const access = await prisma.repoAccess.findMany({
    where: { userId },
    select: {
      repo: { select: { id: true, owner: true, name: true, isPrivate: true, lastSyncedAt: true, lastSyncedCursor: true } },
    },
    orderBy: { addedAt: "desc" },
  });

  return access.map(({ repo }) => ({
    repoId: repo.id,
    owner: repo.owner,
    name: repo.name,
    isPrivate: repo.isPrivate,
    status: repoSyncStatus(repo),
  }));
}

/** Accepts a full GitHub URL, "git@github.com:owner/repo.git", or "owner/repo". */
export function parseRepoInput(input: string): { owner: string; name: string } | null {
  const trimmed = input.trim().replace(/\.git$/, "").replace(/\/$/, "");
  const urlMatch = trimmed.match(/github\.com[/:]([^/]+)\/([^/]+)/);
  const [owner, name] = urlMatch ? [urlMatch[1], urlMatch[2]] : trimmed.split("/");
  if (!owner || !name) return null;
  return { owner, name };
}

export async function addRepo(owner: string, name: string) {
  const repo = await prisma.repo.upsert({
    where: { owner_name: { owner, name } },
    create: { owner, name },
    update: {},
  });
  await repoSyncQueue.add(REPO_SYNC_QUEUE, { repoId: repo.id });
  return repo;
}

/**
 * Dashboard "Sync" click: upsert the Repo row (no re-sync if it already
 * exists — public repos share one underlying copy across every user who's
 * added them) and always attach a RepoAccess row for this user, which is
 * what actually counts toward their account / makes it show in their list.
 * `isPrivate` only matters on first creation — GitHub is the source of
 * truth for whether a repo is private, so an already-known repo keeps
 * whatever value it was created with.
 */
const MANUAL_SYNC_COOLDOWN_MS = 60_000;

/**
 * Shared by every manual-sync trigger (the timeline page's "re-sync" action
 * and, previously, the now-removed REST route) so the cooldown actually
 * applies no matter which UI path enqueues the job — a bare `queue.add`
 * elsewhere would silently bypass it again.
 */
export async function triggerManualSync(
  repoId: string,
  syncAsUserId?: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const repo = await prisma.repo.findUnique({ where: { id: repoId } });
  if (!repo) return { ok: false, error: "not found" };

  if (repo.lastSyncedAt && Date.now() - repo.lastSyncedAt.getTime() < MANUAL_SYNC_COOLDOWN_MS) {
    return { ok: false, error: "synced too recently, try again shortly" };
  }

  await repoSyncQueue.add(REPO_SYNC_QUEUE, { repoId, syncAsUserId });
  return { ok: true };
}

export async function addRepoForUser(userId: string, owner: string, name: string, isPrivate: boolean) {
  let repo = await prisma.repo.findUnique({ where: { owner_name: { owner, name } } });
  let isNew = false;

  if (!repo) {
    repo = await prisma.repo.create({ data: { owner, name, isPrivate } });
    isNew = true;
  }

  await prisma.repoAccess.upsert({
    where: { userId_repoId: { userId, repoId: repo.id } },
    create: { userId, repoId: repo.id },
    update: {},
  });

  if (isNew) {
    await repoSyncQueue.add(REPO_SYNC_QUEUE, { repoId: repo.id, syncAsUserId: userId });
  }

  return { repo, isNew };
}
