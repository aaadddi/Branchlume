import Link from "next/link";
import type { SyncedRepo } from "@/lib/repos";
import type { SyncActionResult } from "@/lib/sync-limits";
import { NavLink } from "@/components/app-sidebar/nav-link";
import { UserMenu } from "@/components/app-sidebar/user-menu";
import { SyncRepoPanel } from "@/components/sync-repo-panel";
import { ThemeToggle } from "@/components/theme-toggle";

const STATUS_DOT: Record<SyncedRepo["status"], string> = {
  synced: "var(--success)",
  syncing: "var(--branch-blue)",
  pending: "var(--muted-faint)",
};

type SidebarUser = { name: string | null | undefined; email: string | null | undefined; image: string | null | undefined };

export function AppSidebar({
  user,
  repos,
  syncAction,
  manualAction,
  signOutAction,
}: {
  /** null for anonymous visitors — /repos/[id] (public repos) lives under this same layout so the sidebar stays mounted while browsing, but it has no repo list or account of its own to show. */
  user: SidebarUser | null;
  repos: SyncedRepo[];
  syncAction: (owner: string, name: string, isPrivate: boolean, installationId?: string) => Promise<SyncActionResult>;
  manualAction: (prevState: SyncActionResult | null, formData: FormData) => Promise<SyncActionResult>;
  signOutAction: () => Promise<void>;
}) {
  const syncedKeys = repos.map((r) => `${r.owner}/${r.name}`);

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-border bg-surface">
      <div className="flex items-center gap-2 px-4 pb-4 pt-5 text-sm font-semibold">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent/15 font-mono text-xs text-accent-ink dark:text-accent">
          &lt;/&gt;
        </span>
        Branchlume
      </div>

      {user && (
        <nav className="px-3">
          <div className="px-2 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-widest text-muted-faint">
            General
          </div>
          <NavLink
            href="/dashboard"
            exact
            className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-muted hover:bg-surface-sunken hover:text-foreground"
            activeClassName="!bg-surface-sunken !text-foreground"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M3 11l9-8 9 8" />
              <path d="M5 10v10h14V10" />
            </svg>
            Home
          </NavLink>
        </nav>
      )}

      {user && (
        <div className="mt-6 flex min-h-0 flex-1 flex-col px-3">
          <div className="flex items-center justify-between px-2 pb-1.5">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-muted-faint">
              Synced repos
            </span>
            <SyncRepoPanel syncedKeys={syncedKeys} syncAction={syncAction} manualAction={manualAction} />
          </div>

          <div className="flex-1 overflow-y-auto">
            {repos.map((r) => (
              <NavLink
                key={r.repoId}
                href={`/repos/${r.repoId}`}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-muted hover:bg-surface-sunken hover:text-foreground"
                activeClassName="!bg-surface-sunken !text-foreground"
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${r.status === "syncing" ? "animate-pulse" : ""}`}
                  style={{ backgroundColor: STATUS_DOT[r.status] }}
                />
                <span className="min-w-0 flex-1 truncate">
                  {r.owner}/{r.name}
                </span>
              </NavLink>
            ))}
            {repos.length === 0 && (
              <p className="px-2.5 py-2 text-xs text-muted-faint">Nothing synced yet — hit + to add one.</p>
            )}
          </div>
        </div>
      )}

      {!user && <div className="flex-1" />}

      <div className="flex items-center gap-2 border-t border-border p-3">
        {user ? (
          <div className="min-w-0 flex-1">
            <UserMenu name={user.name} email={user.email} image={user.image} signOutAction={signOutAction} />
          </div>
        ) : (
          <Link
            href="/"
            className="flex-1 rounded-full bg-foreground px-3 py-2 text-center text-sm font-medium text-background"
          >
            Connect GitHub
          </Link>
        )}
        <ThemeToggle />
      </div>
    </aside>
  );
}
