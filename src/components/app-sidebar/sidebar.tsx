"use client";

import Link from "next/link";
import { useState } from "react";
import type { SyncedRepo } from "@/lib/repos";
import { NavLink } from "@/components/app-sidebar/nav-link";
import { UserMenu } from "@/components/app-sidebar/user-menu";
import { SyncRepoTrigger } from "@/components/sync-repo-trigger";
import { repoIconColor } from "@/lib/repo-color";
import { relativeTime } from "@/lib/format";

const STATUS_DOT: Record<SyncedRepo["status"], string> = {
  synced: "var(--success)",
  syncing: "var(--info)",
  pending: "var(--muted-faint)",
  failed: "var(--danger)",
};

const COLLAPSE_COOKIE = "sidebar-collapsed";
const COLLAPSE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year — read server-side by (app)/layout.tsx

type SidebarUser = {
  name: string | null | undefined;
  email: string | null | undefined;
  image: string | null | undefined;
  plan: "free" | "pro";
};

export function AppSidebar({
  user,
  repos,
  initialCollapsed,
  signOutAction,
}: {
  /** null for anonymous visitors — /repos/[id] (public repos) lives under this same layout so the sidebar stays mounted while browsing, but it has no repo list or account of its own to show. */
  user: SidebarUser | null;
  repos: SyncedRepo[];
  /** Read from the `sidebar-collapsed` cookie server-side, so the first paint already matches the user's last choice — no client-only flash. */
  initialCollapsed: boolean;
  signOutAction: () => Promise<void>;
}) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const activeRepos = repos.filter((r) => !r.archivedAt);
  const archivedRepos = repos.filter((r) => r.archivedAt);

  function toggleCollapsed() {
    setCollapsed((v) => {
      const next = !v;
      document.cookie = `${COLLAPSE_COOKIE}=${next ? "1" : "0"}; path=/; max-age=${COLLAPSE_COOKIE_MAX_AGE}; samesite=lax`;
      return next;
    });
  }

  return (
    <aside
      className={`relative flex h-full shrink-0 flex-col rounded-2xl border border-border bg-surface shadow-card transition-[width] duration-200 ${collapsed ? "w-[76px]" : "w-64"}`}
    >
      <button
        type="button"
        onClick={toggleCollapsed}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        className="absolute -right-3 top-6 z-10 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-surface text-muted-faint shadow-card hover:text-foreground"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          className={`transition-transform duration-200 ${collapsed ? "rotate-180" : ""}`}
        >
          <path d="M15 6l-6 6 6 6" />
        </svg>
      </button>

      <div className={`flex items-center gap-2.5 pb-4 pt-5 text-sm font-semibold ${collapsed ? "justify-center px-0" : "px-4"}`}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent/15 font-mono text-xs text-accent-ink dark:text-accent">
          &lt;/&gt;
        </span>
        {!collapsed && "Branchlume"}
      </div>

      {user && (
        <div className={`pb-4 ${collapsed ? "px-2" : "px-3"}`}>
          <SyncRepoTrigger trigger={collapsed ? "icon" : "button"} />
        </div>
      )}

      {user && (
        <nav className={collapsed ? "px-2" : "px-3"}>
          {!collapsed && (
            <div className="px-2 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-widest text-muted-faint">
              General
            </div>
          )}
          <NavLink
            href="/dashboard"
            exact
            title={collapsed ? "Home" : undefined}
            className={`flex items-center gap-2.5 rounded-lg py-1.5 text-sm font-medium text-muted hover:bg-surface-sunken hover:text-foreground ${collapsed ? "justify-center px-0" : "px-2.5"}`}
            activeClassName="!bg-accent-soft !text-[#C9531A] dark:!text-accent"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="shrink-0">
              <path d="M3 11l9-8 9 8" />
              <path d="M5 10v10h14V10" />
            </svg>
            {!collapsed && "Home"}
          </NavLink>
        </nav>
      )}

      {user && (
        <div className={`mt-6 flex min-h-0 flex-1 flex-col ${collapsed ? "px-2" : "px-3"}`}>
          {!collapsed && (
            <div className="flex items-center justify-between px-2 pb-1.5">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-muted-faint">
                Synced repos
              </span>
              {activeRepos.length > 0 && (
                <span className="rounded-full bg-surface-sunken px-1.5 py-0.5 text-[10px] font-semibold text-muted-faint">
                  {activeRepos.length}
                </span>
              )}
            </div>
          )}

          <div className="flex-1 overflow-y-auto">
            {activeRepos.map((r) => (
              <RepoRow key={r.repoId} repo={r} collapsed={collapsed} />
            ))}
            {activeRepos.length === 0 && !collapsed && (
              <p className="px-2.5 py-2 text-xs text-muted-faint">Nothing synced yet — hit &ldquo;Sync repo&rdquo; above.</p>
            )}

            {/* Collapsed rail has no room for a second labeled section —
                archived repos are still reachable via Manage Repos there. */}
            {!collapsed && archivedRepos.length > 0 && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => setArchivedOpen((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-surface-sunken"
                >
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-muted-faint">
                    Archived
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="rounded-full bg-surface-sunken px-1.5 py-0.5 text-[10px] font-semibold text-muted-faint">
                      {archivedRepos.length}
                    </span>
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      className={`shrink-0 text-muted-faint transition-transform duration-150 ${archivedOpen ? "rotate-180" : ""}`}
                    >
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </span>
                </button>
                {archivedOpen && (
                  <div className="mt-1">
                    {archivedRepos.map((r) => (
                      <RepoRow key={r.repoId} repo={r} collapsed={false} archived />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {!user && <div className="flex-1" />}

      <div className="flex items-center border-t border-border p-3">
        {user ? (
          <div className="min-w-0 flex-1">
            <UserMenu
              name={user.name}
              email={user.email}
              image={user.image}
              plan={user.plan}
              signOutAction={signOutAction}
              collapsed={collapsed}
            />
          </div>
        ) : collapsed ? (
          <Link
            href="/"
            title="Connect GitHub"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-foreground text-xs font-medium text-background"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 .5C5.73.5.5 5.73.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.79-.25.79-.55v-2.17c-3.2.7-3.88-1.36-3.88-1.36-.52-1.34-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.02 1.75 2.68 1.25 3.34.95.1-.74.4-1.25.72-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.51-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.79 0c2.21-1.49 3.18-1.18 3.18-1.18.62 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.7 5.39-5.26 5.67.41.36.78 1.06.78 2.14v3.17c0 .3.21.66.8.55A11.5 11.5 0 0 0 23.5 12c0-6.27-5.23-11.5-11.5-11.5Z" />
            </svg>
          </Link>
        ) : (
          <Link
            href="/"
            className="flex-1 rounded-lg bg-foreground px-3 py-2 text-center text-sm font-medium text-background"
          >
            Connect GitHub
          </Link>
        )}
      </div>
    </aside>
  );
}

function RepoRow({ repo: r, collapsed, archived = false }: { repo: SyncedRepo; collapsed: boolean; archived?: boolean }) {
  return (
    <NavLink
      href={`/repos/${r.repoId}`}
      title={
        collapsed
          ? `${r.owner}/${r.name}${r.status === "failed" && r.lastSyncError ? ` — sync failed: ${r.lastSyncError}` : ""}`
          : undefined
      }
      className={`flex items-center gap-2.5 rounded-lg py-1.5 text-sm text-muted hover:bg-surface-sunken hover:text-foreground ${collapsed ? "justify-center px-0" : "px-2.5"}`}
      activeClassName="!bg-surface-sunken !text-foreground"
    >
      <span className="relative shrink-0">
        <span
          className={`flex h-6 w-6 items-center justify-center rounded-lg text-[11px] font-semibold text-white ${archived ? "opacity-50" : ""}`}
          style={{ backgroundColor: repoIconColor(`${r.owner}/${r.name}`) }}
        >
          {r.name.slice(0, 1).toUpperCase()}
        </span>
        {/* Archived repos don't sync, so a live status dot would be
            meaningless — the collapsed rail simply omits it for them. */}
        {collapsed && !archived && (
          <span
            className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-surface ${r.status === "syncing" ? "animate-pulse" : ""}`}
            style={{ backgroundColor: STATUS_DOT[r.status] }}
          />
        )}
      </span>
      {!collapsed && (
        <>
          <span className={`min-w-0 flex-1 truncate ${archived ? "text-muted-faint" : ""}`}>
            {r.owner}/{r.name}
          </span>
          {archived ? (
            <span className="shrink-0 text-[10px] text-muted-faint">
              {r.lastSyncedAt ? relativeTime(r.lastSyncedAt) : "never synced"}
            </span>
          ) : (
            <span
              title={r.status === "failed" ? (r.lastSyncError ?? "Sync failed") : undefined}
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${r.status === "syncing" ? "animate-pulse" : ""}`}
              style={{ backgroundColor: STATUS_DOT[r.status] }}
            />
          )}
        </>
      )}
    </NavLink>
  );
}
