import { WidgetCard } from "@/components/dashboard/widget-card";
import type { AttributionStats } from "@/lib/attribution-queries";

function BotIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="4" y="8" width="16" height="11" rx="2.5" />
      <path d="M12 4v4M9 13h.01M15 13h.01M9.5 16h5" />
    </svg>
  );
}

const SEGMENTS = [
  { key: "agent", label: "Agent", color: "var(--branch-violet)" },
  { key: "human", label: "Human", color: "var(--branch-teal)" },
  { key: "bot", label: "Bot", color: "var(--branch-blue)" },
  { key: "unclassified", label: "Unclassified", color: "var(--border)" },
] as const;

export function AttributionWidget({ stats, rangeLabel }: { stats: AttributionStats; rangeLabel: string }) {
  const pct = (n: number) => (stats.total === 0 ? 0 : Math.round((n / stats.total) * 100));
  const agentPct = pct(stats.agent);

  return (
    <WidgetCard title="Who wrote this" color="var(--branch-violet)" icon={<BotIcon />}>
      {stats.total === 0 ? (
        <p className="py-2 text-sm text-muted-faint">No commits {rangeLabel}.</p>
      ) : (
        <>
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold tabular-nums text-foreground">{agentPct}%</span>
            <span
              className="text-sm text-muted"
              title="Detected from Co-Authored-By trailers (Claude Code, Cursor, etc.) and known bot commit identities — not an AI guess"
            >
              agent-written
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-faint">
            {stats.agent} of {stats.total} commits on the default branch {rangeLabel}
          </p>

          {/* Single stacked bar rather than four stat tiles — the story here is
              proportion, and a bar shows it without four numbers to compare. */}
          <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-surface-sunken">
            {SEGMENTS.map(({ key, color }) => {
              const value = stats[key];
              if (value === 0) return null;
              return <span key={key} style={{ width: `${(value / stats.total) * 100}%`, backgroundColor: color }} />;
            })}
          </div>

          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {SEGMENTS.map(({ key, label, color }) => {
              const value = stats[key];
              if (value === 0) return null;
              return (
                <span key={key} className="flex items-center gap-1.5 text-[11px] text-muted-faint">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                  {label} {value}
                </span>
              );
            })}
          </div>

          {stats.agents.length > 0 && (
            <p className="mt-3 text-xs text-muted">
              {stats.agents.map((a) => `${a.name} (${a.count})`).join(", ")}
            </p>
          )}

          {stats.mergedPRs > 0 && (
            <div className="mt-3 border-t border-border pt-3">
              <p className="text-sm text-foreground">
                <span className="font-mono font-semibold tabular-nums">
                  {stats.mergedWithoutApproval} of {stats.mergedPRs}
                </span>{" "}
                merged PRs landed with no approving review
              </p>
              {/* Stated as PRs, not as "agent commits" — commit rows only cover
                  the default branch, so there is no honest commit-to-PR join
                  to make here. See attribution-queries.ts. */}
              <p className="mt-0.5 text-[11px] text-muted-faint">Review coverage across all merged PRs {rangeLabel}</p>
            </div>
          )}
        </>
      )}
    </WidgetCard>
  );
}
