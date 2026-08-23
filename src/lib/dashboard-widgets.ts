import { prisma } from "@/lib/prisma";

/**
 * Every widget type except pinned_repo is a singleton — at most one per
 * user, always rendered in this fixed catalog order (v1 customization is
 * show/hide only, no reordering). Absence of a DashboardWidget row for a
 * singleton type means "enabled" — see getWidgetConfigForUser — so shipping
 * this needs no backfill: existing users see today's dashboard unchanged
 * until they actually toggle something off.
 */
export const SINGLETON_WIDGET_TYPES = [
  "digest",
  "risk",
  "attribution",
  "repos",
  "needs_attention",
  "open_prs",
  "activity",
  "overview",
  "sync_health",
  "stale_branches",
  "stale_issues",
  "unusual",
  "contributors",
] as const;

export type SingletonWidgetType = (typeof SINGLETON_WIDGET_TYPES)[number];

export const WIDGET_CATALOG: Record<SingletonWidgetType, { label: string; description: string }> = {
  digest: { label: "While you were away", description: "Plain-English summary of what changed in the last 24 hours." },
  risk: { label: "Needs your eyes", description: "Migrations, auth changes, and other risky diffs flagged automatically." },
  attribution: { label: "Who wrote this", description: "Agent vs. human commit share, and review coverage." },
  repos: { label: "Repositories", description: "Your synced repos, at a glance." },
  needs_attention: { label: "Needs attention", description: "PRs with failing checks, changes requested, or gone stale." },
  open_prs: { label: "Open pull requests", description: "Every open PR across your repos." },
  activity: { label: "Activity", description: "Recent commits, merges, branches, and releases." },
  overview: { label: "Repository overview", description: "Totals and this week's commit trend." },
  sync_health: { label: "Sync health", description: "Any repo that's failed to sync, or is syncing right now." },
  stale_branches: { label: "Stale branches", description: "Open branches with no activity in a while." },
  stale_issues: { label: "Stale issues", description: "Open issues with no activity in a while." },
  contributors: {
    label: "Who's contributing",
    description: "Everyone active across your repos, how much of their work is agent-written, and where it lands.",
  },
  unusual: {
    label: "Unusual changes",
    description: "Pull requests far larger than their repo's normal, and where the change lands.",
  },
};

function isSingletonType(type: string): type is SingletonWidgetType {
  return (SINGLETON_WIDGET_TYPES as readonly string[]).includes(type);
}

/**
 * pinned_repo is the one multi-instance widget type — a user can pin
 * several repos, each its own DashboardWidget row with `config: { repoId }`.
 * Opt-in only: no default instance, unlike the singleton types above.
 */
export const PINNED_REPO_TYPE = "pinned_repo";

export type WidgetConfig = {
  enabled: Record<SingletonWidgetType, boolean>;
  pinnedRepoIds: string[];
};

export async function getWidgetConfigForUser(userId: string): Promise<WidgetConfig> {
  const rows = await prisma.dashboardWidget.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });

  const enabled = Object.fromEntries(SINGLETON_WIDGET_TYPES.map((t) => [t, true])) as Record<
    SingletonWidgetType,
    boolean
  >;
  const pinnedRepoIds: string[] = [];

  for (const row of rows) {
    if (row.type === PINNED_REPO_TYPE) {
      if (!row.enabled) continue;
      const repoId = (row.config as { repoId?: string } | null)?.repoId;
      if (repoId) pinnedRepoIds.push(repoId);
    } else if (isSingletonType(row.type)) {
      enabled[row.type] = row.enabled;
    }
  }

  return { enabled, pinnedRepoIds };
}

/**
 * Toggles a singleton widget on/off for this user. No @@unique([userId,
 * type]) constraint exists (pinned_repo needs multiple rows per type), so
 * this can't be a single Prisma upsert — find-then-update-or-create instead.
 * A genuine double-click race could create two rows for the same type; the
 * read side just takes the last one it sees, which is harmless for a
 * personal on/off toggle.
 */
export async function setWidgetEnabled(userId: string, type: SingletonWidgetType, enabled: boolean): Promise<void> {
  const existing = await prisma.dashboardWidget.findFirst({ where: { userId, type } });
  if (existing) {
    await prisma.dashboardWidget.update({ where: { id: existing.id }, data: { enabled } });
  } else {
    await prisma.dashboardWidget.create({ data: { userId, type, enabled } });
  }
}

/** Pins a repo to the dashboard — verifies the user actually has access to it first, same gate as any other repo-scoped mutation. */
export async function pinRepoForUser(userId: string, repoId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const access = await prisma.repoAccess.findUnique({ where: { userId_repoId: { userId, repoId } } });
  if (!access) return { ok: false, error: "not found" };

  const already = await prisma.dashboardWidget.findFirst({
    where: { userId, type: PINNED_REPO_TYPE, config: { path: ["repoId"], equals: repoId } },
  });
  if (already) return { ok: true };

  await prisma.dashboardWidget.create({ data: { userId, type: PINNED_REPO_TYPE, config: { repoId } } });
  return { ok: true };
}

export async function unpinRepoForUser(userId: string, repoId: string): Promise<void> {
  await prisma.dashboardWidget.deleteMany({
    where: { userId, type: PINNED_REPO_TYPE, config: { path: ["repoId"], equals: repoId } },
  });
}
