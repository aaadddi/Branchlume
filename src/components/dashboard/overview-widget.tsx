import type { ReactNode } from "react";
import { CommitTrendChart } from "@/components/dashboard/commit-trend-chart";
import { WidgetCard } from "@/components/dashboard/widget-card";
import type { DailyPoint } from "@/lib/trend";

export function OverviewWidget({
  repoCount,
  branchCount,
  contributorCount,
  commitsInRange,
  rangeLabel,
  trend,
  trendPoints,
}: {
  repoCount: number;
  branchCount: number;
  contributorCount: number;
  commitsInRange: number;
  /** "this week" (default/"all"), or "today"/"this month"/"this year"/"in range" once the dashboard's date filter picks something specific. */
  rangeLabel: string;
  trend: { label: string; up: boolean };
  trendPoints: DailyPoint[];
}) {
  return (
    <WidgetCard
      title="Repository overview"
      color="var(--success)"
      icon={
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M12 20V10M18 20V4M6 20v-4" />
        </svg>
      }
    >
      <div className="flex flex-col gap-4 py-1 sm:flex-row sm:items-start">
        <div className="flex gap-2 sm:w-64 sm:shrink-0">
          <Stat
            label="Repos"
            value={repoCount}
            color="var(--branch-blue)"
            icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 2L2 7l10 5 10-5-10-5z" />
                <path d="M2 17l10 5 10-5" />
              </svg>
            }
          />
          <Stat
            label="Branches"
            value={branchCount}
            color="var(--branch-violet)"
            icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="6" cy="6" r="2.5" />
                <circle cx="6" cy="18" r="2.5" />
                <path d="M6 8.5V15.5" />
                <path d="M6 8.5a6 6 0 0 0 6 6h2" />
              </svg>
            }
          />
          <Stat
            label="Contributors"
            value={contributorCount}
            color="var(--branch-teal)"
            icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
            }
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl font-semibold text-foreground">{commitsInRange}</span>
            <span className="text-xs text-muted-faint">commits {rangeLabel}</span>
            {trend.label !== "—" && (
              <span className="text-xs" style={{ color: trend.up ? "var(--success)" : "var(--danger)" }}>
                {trend.label}
              </span>
            )}
          </div>
          <CommitTrendChart points={trendPoints} className="mt-1 h-28 w-full" />
        </div>
      </div>
    </WidgetCard>
  );
}

function Stat({ label, value, icon, color }: { label: string; value: number; icon: ReactNode; color: string }) {
  return (
    <div className="flex-1 rounded-lg bg-surface-sunken px-3 py-2.5">
      <span
        className="mb-1.5 flex h-6 w-6 items-center justify-center rounded-md"
        style={{ backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)`, color }}
      >
        {icon}
      </span>
      <div className="text-lg font-semibold text-foreground">{value}</div>
      <div className="text-[11px] text-muted-faint">{label}</div>
    </div>
  );
}
