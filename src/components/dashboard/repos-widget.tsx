import Link from "next/link";
import { relativeTime } from "@/lib/format";
import { repoIconColor } from "@/lib/repo-color";
import { StatusPill, type SyncStatus } from "@/components/status-pill";
import { WidgetCard } from "@/components/dashboard/widget-card";

export type RepoSummary = {
  repoId: string;
  owner: string;
  name: string;
  status: SyncStatus;
  branchCount: number;
  commitCount: number;
  lastActivity: Date | null;
};

export function ReposWidget({ repos }: { repos: RepoSummary[] }) {
  return (
    <WidgetCard
      title="Repositories"
      color="var(--branch-blue)"
      icon={
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M12 2L2 7l10 5 10-5-10-5z" />
          <path d="M2 17l10 5 10-5" />
          <path d="M2 12l10 5 10-5" />
        </svg>
      }
    >
      {repos.map((r) => (
        <Link
          key={r.repoId}
          href={`/repos/${r.repoId}`}
          className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0 hover:bg-surface-sunken"
        >
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white"
            style={{ backgroundColor: repoIconColor(`${r.owner}/${r.name}`) }}
          >
            {r.name.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-foreground">
              {r.owner}/{r.name}
            </div>
            <div className="truncate text-xs text-muted-faint">
              {r.branchCount} branches · {r.commitCount} commits ·{" "}
              {r.lastActivity ? `active ${relativeTime(r.lastActivity)}` : "no activity yet"}
            </div>
          </div>
          <StatusPill status={r.status} />
        </Link>
      ))}
    </WidgetCard>
  );
}
