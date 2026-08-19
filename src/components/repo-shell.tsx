import Link from "next/link";
import type { ReactNode } from "react";
import { prisma } from "@/lib/prisma";
import { BranchThumbnail, type ThumbnailBranch } from "@/components/branch-thumbnail";
import { StatusPill, type SyncStatus } from "@/components/status-pill";
import { RepoSyncPoller } from "@/components/repo-sync-poller";
import { RepoSummaryCards } from "@/components/repo-summary-cards";
import { relativeTime } from "@/lib/format";

const TABS = [
  { key: "timeline", label: "Timeline", href: "" },
  { key: "changelog", label: "Changelog", href: "/changelog" },
  { key: "contributors", label: "Contributors", href: "/contributors" },
  { key: "issues", label: "Issues", href: "/issues" },
] as const;

/**
 * The four cards below the tab nav are a page-wide summary (one per tab),
 * not a Timeline-specific feature — so this fetches its own data and lives
 * here rather than being prop-drilled in by all five callers (page.tsx x4
 * + the not-yet-synced early-return branch), matching how each caller
 * already independently fetches its own `topBranches` today.
 */
export async function RepoShell({
  repo,
  status,
  lastSyncedAt,
  archivedAt,
  topBranches,
  activeTab,
  children,
}: {
  repo: { id: string; owner: string; name: string };
  status: SyncStatus;
  /** Only used when `archivedAt` is set — an archived repo shows "Last synced" instead of a live status pill, since it no longer syncs at all. */
  lastSyncedAt?: Date | null;
  archivedAt?: Date | null;
  topBranches: ThumbnailBranch[];
  activeTab: (typeof TABS)[number]["key"];
  children: ReactNode;
}) {
  const [commitCount, lastCommit, openIssueCount, latestRelease, releaseCount, contributorCount, avatarAuthors] =
    await Promise.all([
      prisma.event.count({ where: { repoId: repo.id, type: { in: ["commit", "merge"] } } }),
      prisma.event.findFirst({
        where: { repoId: repo.id, type: { in: ["commit", "merge"] } },
        orderBy: { timestamp: "desc" },
        select: { timestamp: true, messageSummary: true },
      }),
      prisma.issue.count({ where: { repoId: repo.id, state: "open" } }),
      prisma.event.findFirst({
        where: { repoId: repo.id, type: "release_tag" },
        orderBy: { timestamp: "desc" },
        select: { timestamp: true, messageSummary: true },
      }),
      prisma.event.count({ where: { repoId: repo.id, type: "release_tag" } }),
      prisma.author.count({ where: { repoId: repo.id } }),
      // Avatar stack preview — just the first few with a known avatar, not a
      // ranked "top contributors" query (that's the Contributors tab's job).
      prisma.author.findMany({
        where: { repoId: repo.id, avatarUrl: { not: null }, login: { not: null } },
        take: 5,
        select: { login: true, avatarUrl: true },
      }),
    ]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Archived repos never sync, so polling would just run forever
          against a status that can't change. */}
      {!archivedAt && <RepoSyncPoller repoId={repo.id} status={status} />}
      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 md:px-8 2xl:max-w-[1700px]">
        <Link href="/" className="text-sm text-muted hover:text-foreground">
          &larr; back
        </Link>

        <div className="mt-4 flex items-center gap-3">
          <div className="flex h-11 w-16 items-center justify-center rounded-xl border border-border bg-surface shadow-card">
            <BranchThumbnail branches={topBranches} width={56} height={30} />
          </div>
          <div>
            <div className="text-lg font-semibold">{repo.name}</div>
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
                <StatusPill status={status} />
              )}
            </div>
          </div>
        </div>

        <nav className="mt-5 flex gap-1 border-b border-border">
          {TABS.map((t) => (
            <Link
              key={t.key}
              href={`/repos/${repo.id}${t.href}`}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
                activeTab === t.key
                  ? "border-accent text-accent-ink dark:text-accent"
                  : "border-transparent text-muted hover:text-foreground"
              }`}
            >
              {t.label}
            </Link>
          ))}
        </nav>

        <RepoSummaryCards
          repoId={repo.id}
          commits={{ count: commitCount, last: lastCommit }}
          openIssueCount={openIssueCount}
          changelog={{ latest: latestRelease, releaseCount }}
          contributors={{
            count: contributorCount,
            // The query already filters login/avatarUrl not-null — Prisma's
            // types just don't narrow on `where`, so re-assert it here.
            avatars: avatarAuthors.filter((a): a is { login: string; avatarUrl: string } => a.login !== null),
          }}
        />
      </div>
      {children}
    </div>
  );
}
