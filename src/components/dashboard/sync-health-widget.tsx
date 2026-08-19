import Link from "next/link";
import { StatusPill } from "@/components/status-pill";
import { WidgetCard } from "@/components/dashboard/widget-card";
import type { SyncHealthRepo } from "@/lib/dashboard-queries";

export function SyncHealthWidget({ repos }: { repos: SyncHealthRepo[] }) {
  return (
    <WidgetCard
      title="Sync health"
      color="var(--info)"
      icon={
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M23 4v6h-6" />
          <path d="M1 20v-6h6" />
          <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
        </svg>
      }
    >
      {repos.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">Everything&rsquo;s synced &mdash; nothing to check.</p>
      ) : (
        repos.map((r) => (
          <Link
            key={r.repoId}
            href={`/repos/${r.repoId}`}
            title={r.lastSyncError ?? undefined}
            className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0 hover:bg-surface-sunken"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-foreground">
                {r.owner}/{r.name}
              </div>
              {r.status === "failed" && r.lastSyncError && (
                <div className="truncate text-xs text-muted-faint">{r.lastSyncError}</div>
              )}
            </div>
            <StatusPill status={r.status} />
          </Link>
        ))
      )}
    </WidgetCard>
  );
}
