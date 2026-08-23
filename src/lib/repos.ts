import { prisma } from "@/lib/prisma";
import { enqueueRepoSync } from "@/lib/queue";
import { REPO_LIMITS, type SyncActionResult } from "@/lib/sync-limits";

export { FREE_TIER_REPO_LIMIT, type SyncActionResult } from "@/lib/sync-limits";

export type RepoStatus = "synced" | "syncing" | "pending" | "failed";

export type SyncedRepo = {
  repoId: string;
  owner: string;
  name: string;
  isPrivate: boolean;
  status: RepoStatus;
  lastSyncError: string | null;
  lastSyncedAt: Date | null;
  archivedAt: Date | null;
  /** Opt-in gate for sending this repo's code to an LLM (ROADMAP.md R1). */
  aiEnabled: boolean;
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

/**
 * The dashboard's data source: repos this user has already synced, read
 * entirely from the local DB — no GitHub call. Includes archived repos —
 * callers that shouldn't show them (the dashboard's active grid) filter on
 * `archivedAt`; the sidebar and Manage Repos page need both groups.
 */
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
          archivedAt: true,
          aiEnabled: true,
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
    lastSyncedAt: repo.lastSyncedAt,
    archivedAt: repo.archivedAt,
    aiEnabled: repo.aiEnabled,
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

  // Archived means "we don't sync this anymore" — enforced here rather than
  // just hiding the UI's resync button, since this function is also the
  // webhook-triggered sync's entry point (github-webhooks.ts), which has no
  // button to hide.
  if (repo.archivedAt) return { ok: false, error: "repo is archived" };

  if (repo.lastSyncedAt && Date.now() - repo.lastSyncedAt.getTime() < MANUAL_SYNC_COOLDOWN_MS) {
    return { ok: false, error: "synced too recently, try again shortly" };
  }

  await enqueueRepoSync(repoId, syncAsUserId);
  return { ok: true };
}

/** Verifies the requesting user actually has access to this repo before any manage-repos mutation (archive/unarchive/delete). */
async function requireRepoAccess(userId: string, repoId: string) {
  const access = await prisma.repoAccess.findUnique({ where: { userId_repoId: { userId, repoId } } });
  return access !== null;
}

/** Manage Repos "Archive" action — stops sync (see triggerManualSync) without touching already-synced data. */
export async function archiveRepoForUser(userId: string, repoId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await requireRepoAccess(userId, repoId))) return { ok: false, error: "not found" };
  await prisma.repo.update({ where: { id: repoId }, data: { archivedAt: new Date() } });
  return { ok: true };
}

/** Manage Repos "Unarchive" action — resumes sync eligibility and kicks off an immediate resync rather than leaving it to wait for the next scan tick. */
export async function unarchiveRepoForUser(userId: string, repoId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await requireRepoAccess(userId, repoId))) return { ok: false, error: "not found" };
  await prisma.repo.update({ where: { id: repoId }, data: { archivedAt: null } });
  await enqueueRepoSync(repoId, userId);
  return { ok: true };
}

/**
 * Manage Repos "Delete" action. Always removes the calling user's own
 * RepoAccess; only cascades a full purge of the Repo and every table that
 * references it (events, branches, aggregates, PRs, issues, authors — see
 * schema.prisma's onDelete: Cascade) once nobody else still has access to
 * it. A public repo shared by other users survives for them; a repo only
 * this user ever added disappears from Branchlume entirely.
 */
export async function deleteRepoForUser(userId: string, repoId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await requireRepoAccess(userId, repoId))) return { ok: false, error: "not found" };

  await prisma.repoAccess.delete({ where: { userId_repoId: { userId, repoId } } });

  const remainingAccess = await prisma.repoAccess.count({ where: { repoId } });
  if (remainingAccess === 0) {
    await prisma.repo.delete({ where: { id: repoId } });
  }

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
  // keeps what it has. Archived repos don't count either — archiving is
  // meant to free up room, not just pause syncing while still occupying a
  // slot.
  if (!alreadyHasAccess) {
    // Plan-aware now that a paid tier exists. This read the free cap
    // unconditionally when `free` was the only plan, which would have quietly
    // capped a paying account at the free number — the kind of bug that only
    // shows up as a support ticket from the one person who paid.
    const [syncedCount, account] = await Promise.all([
      prisma.repoAccess.count({ where: { userId, repo: { archivedAt: null } } }),
      prisma.user.findUnique({ where: { id: userId }, select: { plan: true } }),
    ]);
    if (syncedCount >= REPO_LIMITS[account?.plan ?? "free"]) {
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

  // Clicking "Sync" on a repo the user already has but archived reads as
  // "bring this back," same as the Manage Repos page's Unarchive button —
  // otherwise it's a silent dead end (alreadyHasAccess skips everything
  // below, so nothing would actually happen).
  const wasArchived = repo.archivedAt !== null;
  if (wasArchived) {
    repo = await prisma.repo.update({ where: { id: repo.id }, data: { archivedAt: null } });
  }

  await prisma.repoAccess.upsert({
    where: { userId_repoId: { userId, repoId: repo.id } },
    create: { userId, repoId: repo.id },
    update: {},
  });

  if (isNew || wasArchived) {
    await enqueueRepoSync(repo.id, userId);
  }

  return { ok: true, repoId: repo.id, isNew };
}

/**
 * Opt a repo in or out of AI features. Scoped through RepoAccess rather than
 * taking a bare repoId: a public Repo row is shared by every user who synced
 * it, so this must confirm the caller actually has it before flipping a flag
 * that causes their code to be sent to a model provider.
 */
export async function setRepoAiEnabled(userId: string, repoId: string, enabled: boolean): Promise<void> {
  const access = await prisma.repoAccess.findUnique({
    where: { userId_repoId: { userId, repoId } },
  });
  if (!access) return;
  await prisma.repo.update({ where: { id: repoId }, data: { aiEnabled: enabled } });
}
