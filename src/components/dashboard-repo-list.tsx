"use client";

import { useSyncExternalStore } from "react";
import { RepoCard } from "@/components/repo-card";
import { RepoGridCard } from "@/components/repo-grid-card";
import { RepoSyncStatus } from "@/components/repo-sync-status";
import type { ThumbnailBranch } from "@/components/branch-thumbnail";
import type { DailyPoint } from "@/lib/trend";
import type { RepoStatus } from "@/lib/repos";
import type { RepoStats } from "@/lib/repo-cards";

export type DashboardRepoData = {
  repoId: string;
  owner: string;
  name: string;
  isPrivate: boolean;
  status: RepoStatus;
  branches: ThumbnailBranch[];
  sparkline: DailyPoint[];
  stats: RepoStats;
};

type View = "card" | "list";
const STORAGE_KEY = "dashboard-repo-view";

// Remembered view lives outside React state, following the same
// useSyncExternalStore pattern as lib/theme.ts — reading localStorage
// during render (client-only) instead of setState-in-an-effect avoids both
// a cascading extra render and a server/client hydration mismatch, since
// the server snapshot always reports the same default the initial markup
// used.
const viewListeners = new Set<() => void>();

function subscribeView(listener: () => void) {
  viewListeners.add(listener);
  return () => viewListeners.delete(listener);
}
function getViewSnapshot(): View {
  return localStorage.getItem(STORAGE_KEY) === "list" ? "list" : "card";
}
function getViewServerSnapshot(): View {
  return "card";
}
function setStoredView(next: View) {
  localStorage.setItem(STORAGE_KEY, next);
  viewListeners.forEach((l) => l());
}

export function DashboardRepoList({ repos }: { repos: DashboardRepoData[] }) {
  const view = useSyncExternalStore(subscribeView, getViewSnapshot, getViewServerSnapshot);

  if (repos.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-faint">
        Nothing synced yet.
      </p>
    );
  }

  return (
    <div>
      {/* Left-aligned, not justify-end — this sits directly above the repo
          list, which itself starts flush with the page's left edge (as does
          the "+ Sync a repo" button above). A right-aligned toggle would
          float disconnected from list view's narrower, left-aligned rows. */}
      <div className="mb-3 flex justify-start">
        <div className="inline-flex items-center gap-1 rounded-full border border-border bg-surface p-1 shadow-card">
          <button
            type="button"
            onClick={() => setStoredView("card")}
            aria-pressed={view === "card"}
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              view === "card" ? "bg-surface-sunken text-foreground" : "text-muted hover:text-foreground"
            }`}
          >
            Cards
          </button>
          <button
            type="button"
            onClick={() => setStoredView("list")}
            aria-pressed={view === "list"}
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              view === "list" ? "bg-surface-sunken text-foreground" : "text-muted hover:text-foreground"
            }`}
          >
            List
          </button>
        </div>
      </div>

      {view === "card" ? (
        <div key="card" className="grid animate-view-fade-in grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {repos.map((r) => (
            <RepoGridCard
              key={`${r.owner}/${r.name}`}
              href={r.status === "synced" ? `/repos/${r.repoId}` : undefined}
              owner={r.owner}
              name={r.name}
              isPrivate={r.isPrivate}
              branches={r.branches}
              sparkline={r.sparkline}
              stats={r.stats}
              status={<RepoSyncStatus repoId={r.repoId} initialStatus={r.status} />}
            />
          ))}
        </div>
      ) : (
        <div key="list" className="flex animate-view-fade-in flex-col gap-2">
          {repos.map((r) => (
            <RepoCard
              key={`${r.owner}/${r.name}`}
              href={r.status === "synced" ? `/repos/${r.repoId}` : undefined}
              owner={r.owner}
              name={r.name}
              isPrivate={r.isPrivate}
              branches={r.branches}
              sparkline={r.sparkline}
              meta={
                <>
                  <Stat value={r.stats.commitCount} label="commits" />
                  <Stat value={r.stats.branchCount} label="branches" />
                  <Stat value={r.stats.contributorCount} label="contributors" />
                </>
              }
              right={<RepoSyncStatus repoId={r.repoId} initialStatus={r.status} />}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <span>
      <span className="font-medium text-foreground">{value.toLocaleString()}</span> {label}
    </span>
  );
}
