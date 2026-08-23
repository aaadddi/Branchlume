import Link from "next/link";
import type { ReactNode } from "react";
import { prisma } from "@/lib/prisma";
import { BranchThumbnail, type ThumbnailBranch } from "@/components/branch-thumbnail";
import { StatusPill, type SyncStatus } from "@/components/status-pill";
import { RepoSyncPoller } from "@/components/repo-sync-poller";
import { relativeTime } from "@/lib/format";
import { AskRepo } from "@/components/ask-repo";

/** What section of a repo is currently open — still needed to pick the Changelog count/link below and to know when we're already on it. */
type RepoTab = "timeline" | "changelog" | "contributors" | "issues";

/**
 * Per-tab counts shown right in the nav label — replaced an earlier version
 * of this (four summary cards below the nav) that the user tried live and
 * called "pointless," wanting just the number next to each tab heading
 * instead. Fetched here (not prop-drilled from all five callers) for the
 * same reason the cards were: matches how each caller already independently
 * fetches its own `topBranches` today.
 */
export async function RepoShell({
  repo,
  status,
  lastSyncedAt,
  lastSyncError,
  archivedAt,
  topBranches,
  activeTab,
  children,
}: {
  repo: { id: string; owner: string; name: string };
  status: SyncStatus;
  /** Only used when `archivedAt` is set — an archived repo shows "Last synced" instead of a live status pill, since it no longer syncs at all. */
  lastSyncedAt?: Date | null;
  /**
   * Shown as the "Failed" pill's hover tooltip — otherwise the header offers
   * no way to find out what failed short of digging into Manage Repos. A
   * successful sync always clears this column (see sync-worker.ts), so it's
   * safe to pass through unconditionally: it can only be non-null when the
   * status is actually "failed" right now, never a stale leftover from an
   * earlier failure that a later sync fixed.
   */
  lastSyncError?: string | null;
  archivedAt?: Date | null;
  topBranches: ThumbnailBranch[];
  activeTab: RepoTab;
  children: ReactNode;
}) {
  const [commitCount, openIssueCount, releaseCount, contributorCount] = await Promise.all([
    prisma.event.count({ where: { repoId: repo.id, type: { in: ["commit", "merge"] } } }),
    prisma.issue.count({ where: { repoId: repo.id, state: "open" } }),
    prisma.event.count({ where: { repoId: repo.id, type: "release_tag" } }),
    prisma.author.count({ where: { repoId: repo.id } }),
  ]);
  const tabCounts: Record<RepoTab, number> = {
    timeline: commitCount,
    changelog: releaseCount,
    contributors: contributorCount,
    issues: openIssueCount,
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Archived repos never sync, so polling would just run forever
          against a status that can't change. */}
      {!archivedAt && <RepoSyncPoller repoId={repo.id} status={status} />}
      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 md:px-8 2xl:max-w-[1700px]">
        <Link href="/" className="text-sm text-muted hover:text-foreground">
          &larr; back
        </Link>

        {/* flex-wrap: the header used to be just thumbnail + name/status, which
            always fit one line. The Changelog link is a third item pushed to
            the far right with ml-auto, and a long repo name plus that link
            can outgrow a narrow screen — wrap lets it drop to its own line
            instead of clipping. */}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div className="flex h-11 w-16 items-center justify-center rounded-xl border border-border bg-surface shadow-card">
            <BranchThumbnail branches={topBranches} width={56} height={30} />
          </div>
          <div className="min-w-0">
            <div className="truncate text-lg font-semibold">{repo.name}</div>
            <div className="flex items-center gap-2 text-xs text-muted">
              {repo.owner}
              {archivedAt ? (
                <span
                  title={`Archived ${relativeTime(archivedAt)}`}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{ backgroundColor: "var(--surface-sunken)", color: "var(--muted-faint)" }}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--muted-faint)" }} />
                  {lastSyncedAt ? `Last synced ${relativeTime(lastSyncedAt)}` : "Never synced"}
                </span>
              ) : (
                <StatusPill status={status} title={lastSyncError ?? undefined} />
              )}
            </div>
          </div>

          {/* The Timeline/Changelog/Contributors/Issues tab bar that used to
              sit below the header is gone — the timeline page now embeds
              compact Contributors and Issues sections of its own (each with
              its own "View all" link to the full page), so the only route
              that bar was the sole way to reach is Changelog. That stays
              reachable here instead of restoring a whole nav row for it. */}
          {/* Ask lives in the header, not in a tab. The tab bar was removed on
              purpose, and a question is something you ask from wherever you
              are rather than a place you navigate to. */}
          <div className="ml-auto flex shrink-0 items-center gap-3">
            {activeTab !== "changelog" && (
              <Link
                href={`/repos/${repo.id}/changelog`}
                className="text-xs text-muted hover:text-accent-ink dark:hover:text-accent"
              >
                Changelog{tabCounts.changelog > 0 ? ` (${tabCounts.changelog})` : ""}
              </Link>
            )}
            <Link
              href={`/repos/${repo.id}/architecture`}
              className="text-xs text-muted hover:text-accent-ink dark:hover:text-accent"
            >
              Architecture
            </Link>
            <AskRepo repoId={repo.id} owner={repo.owner} repoName={repo.name} />
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}
