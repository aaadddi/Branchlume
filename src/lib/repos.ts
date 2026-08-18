import { prisma } from "@/lib/prisma";
import { enqueueRepoSync } from "@/lib/queue";
import { FREE_TIER_REPO_LIMIT, type SyncActionResult } from "@/lib/sync-limits";

export { FREE_TIER_REPO_LIMIT, type SyncActionResult } from "@/lib/sync-limits";

export type RepoStatus = "synced" | "syncing" | "pending" | "failed";

export type SyncedRepo = {
  repoId: string;
  owner: string;
  name: string;
  isPrivate: boolean;
  status: RepoStatus;
  lastSyncError: string | null;
};

/**
 * Shared with the dashboard's status-poll route so both read the same rule
 * for what counts as "synced". A failure is only the *current* state if
 * it's more recent than the last success — a repo that synced fine
 * yesterday and just failed a routine resync should read "failed", but one
 * that failed once and then synced fine since should read "synced", not
 * carry the old failure forever.
 */
export function repoSyncStatus(repo: {
  lastSyncedAt: Date | null;
  lastSyncedCursor: string | null;
  lastSyncFailedAt: Date | null;
}): RepoStatus {
  if (repo.lastSyncFailedAt && (!repo.lastSyncedAt || repo.lastSyncFailedAt > repo.lastSyncedAt)) {
    return "failed";
  }
  return repo.lastSyncedAt ? "synced" : repo.lastSyncedCursor ? "syncing" : "pending";
}

/** The dashboard's data source: repos this user has already synced, read entirely from the local DB — no GitHub call. */
export async function getSyncedReposForUser(userId: string): Promise<SyncedRepo[]> {
  const access = await prisma.repoAccess.findMany({
    where: { userId },
    select: {
      repo: {
        select: {
          id: true,
          owner: true,
          name: true,
          isPrivate: true,
          lastSyncedAt: true,
          lastSyncedCursor: true,
          lastSyncFailedAt: true,
          lastSyncError: true,
        },
      },
    },
    orderBy: { addedAt: "desc" },
  });

  return access.map(({ repo }) => ({
    repoId: repo.id,
    owner: repo.owner,
    name: repo.name,
    isPrivate: repo.isPrivate,
    status: repoSyncStatus(repo),
    lastSyncError: repoSyncStatus(repo) === "failed" ? repo.lastSyncError : null,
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
  await enqueueRepoSync(repo.id);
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

  await enqueueRepoSync(repoId, syncAsUserId);
  return { ok: true };
}

export async function addRepoForUser(
  userId: string,
  owner: string,
  name: string,
  isPrivate: boolean,
  installationId?: string
): Promise<SyncActionResult> {
  let repo = await prisma.repo.findUnique({ where: { owner_name: { owner, name } } });

  const alreadyHasAccess = repo
    ? await prisma.repoAccess.findUnique({ where: { userId_repoId: { userId, repoId: repo.id } } })
    : null;

  // The cap only gates *new* additions — re-adding a repo this user already
  // has (or the worker resuming an in-progress sync) never counts against
  // it, and an account that was already over the limit before it existed
  // keeps what it has.
  if (!alreadyHasAccess) {
    const syncedCount = await prisma.repoAccess.count({ where: { userId } });
    if (syncedCount >= FREE_TIER_REPO_LIMIT) {
      return { ok: false, error: "limit_reached" };
    }
  }

  let isNew = false;
  if (!repo) {
    repo = await prisma.repo.create({ data: { owner, name, isPrivate, installationId } });
    isNew = true;
  } else if (installationId && repo.installationId !== installationId) {
    // Backfill even onto an existing repo — e.g. it was first added as
    // public via OAuth, and this user is now adding it through an
    // installation that also covers it. Keeps sync on the more capable,
    // correctly-scoped token going forward.
    repo = await prisma.repo.update({ where: { id: repo.id }, data: { installationId } });
  }

  await prisma.repoAccess.upsert({
    where: { userId_repoId: { userId, repoId: repo.id } },
    create: { userId, repoId: repo.id },
    update: {},
  });

  if (isNew) {
    await enqueueRepoSync(repo.id, userId);
  }

  return { ok: true, repoId: repo.id, isNew };
}
