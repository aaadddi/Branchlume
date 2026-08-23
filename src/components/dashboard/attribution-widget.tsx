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

          {/* How much of that number is evidence. Shown right under the
              headline rather than in a detail section, because a percentage
              that is partly deduced should never be read without knowing
              which part. */}
          {stats.agent > 0 && (
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
              {stats.confidence.verified > 0 && (
                <span style={{ color: "var(--success)" }} title="Stated by the commit itself: a Co-Authored-By trailer or a known agent identity">
                  {stats.confidence.verified} verified
                </span>
              )}
              {stats.confidence.inferred > 0 && (
                <span style={{ color: "var(--warning)" }} title="Deduced from commit cadence — circumstantial, not stated">
                  {stats.confidence.inferred} inferred from cadence
                </span>
              )}
              {stats.confidence.unknown > 0 && (
                <span className="text-muted-faint" title="Classified before confidence was recorded">
                  {stats.confidence.unknown} unrecorded
                </span>
              )}
            </p>
          )}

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

          {/* Folded onto the confidence line rather than given a row of its
              own — "Claude (18)" beside "18 verified" is the same sentence. */}
          {stats.agents.length > 0 && (
            <p className="mt-1 text-[11px] text-muted-faint">
              {stats.agents.map((a) => `${a.name} (${a.count})`).join(", ")}
            </p>
          )}

          {/* Collapsed by default. It is the glance number's supporting
              detail rather than the number itself, it is the single tallest
              thing in this card, and the Contributors widget now reports areas
              per person — so open by choice, not by default. */}
          {stats.areas.length > 0 && (
            <details className="group mt-3 border-t border-border pt-3">
              <summary className="cursor-pointer list-none text-[11px] font-medium uppercase tracking-[0.1em] text-muted-faint hover:text-muted">
                Where agent work lands
                <span className="ml-1 inline-block transition-transform group-open:rotate-90">&rsaquo;</span>
              </summary>
              <div className="mt-2 flex flex-col gap-1.5">
                {/* Three, not five. This is the glance number's supporting
                    detail, and five bars made the card taller than the viewport
                    it sits in. */}
                {stats.areas.slice(0, 3).map((a) => {
                  const share = a.total === 0 ? 0 : Math.round((a.agent / a.total) * 100);
                  return (
                    <div
                      key={a.area}
                      className="grid grid-cols-[minmax(0,1fr)_70px_34px] items-center gap-2 text-[11px]"
                    >
                      <code className="truncate font-mono text-foreground" title={a.area}>
                        {a.area}
                      </code>
                      {/* Share of THIS area's changes that were agent-written —
                          not the area's share of all agent work. The first
                          answers "who works here", which is the question; the
                          second just re-describes where the repo is busiest. */}
                      <span className="h-1.5 overflow-hidden rounded-full bg-surface-sunken">
                        <span
                          className="block h-full rounded-full"
                          style={{ width: `${share}%`, backgroundColor: "var(--branch-violet)" }}
                        />
                      </span>
                      <span className="text-right tabular-nums text-muted-faint">{share}%</span>
                    </div>
                  );
                })}
              </div>
              {/* The denominator, always. This is computed from whatever file
                  history has been recorded so far, which fills in a few commits
                  per sync — a share drawn from 3 of 40 commits is not wrong,
                  but showing it without saying so would be. */}
              <p className="mt-2 text-[11px] text-muted-faint">
                From {stats.areaCoverage.commitsWithFiles} of {stats.areaCoverage.commitsTotal} commits with recorded
                file history
              </p>
            </details>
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
