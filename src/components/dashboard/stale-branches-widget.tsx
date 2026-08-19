import Link from "next/link";
import { relativeTime } from "@/lib/format";
import { repoIconColor } from "@/lib/repo-color";
import { WidgetCard } from "@/components/dashboard/widget-card";
import type { StaleBranch } from "@/lib/dashboard-queries";

export function StaleBranchesWidget({ branches }: { branches: StaleBranch[] }) {
  return (
    <WidgetCard
      title="Stale branches"
      color="var(--warning)"
      icon={
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 6v6l4 2" />
        </svg>
      }
    >
      {branches.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">No open branches have gone quiet.</p>
      ) : (
        branches.map((b) => (
          <Link
            key={`${b.repoId}-${b.branchName}`}
            href={`/repos/${b.repoId}`}
            className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0 hover:bg-surface-sunken"
          >
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white"
              style={{ backgroundColor: repoIconColor(`${b.owner}/${b.name}`) }}
            >
              {b.name.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-foreground">{b.branchName}</div>
              <div className="truncate text-xs text-muted-faint">
                {b.owner}/{b.name}
              </div>
            </div>
            <span
              className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{ backgroundColor: "var(--warning-soft)", color: "var(--warning)" }}
            >
              Quiet {relativeTime(b.lastActivity)}
            </span>
          </Link>
        ))
      )}
    </WidgetCard>
  );
}
