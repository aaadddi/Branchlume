import { WidgetCard } from "@/components/dashboard/widget-card";
import { relativeTime } from "@/lib/format";
import type { AttributionStats } from "@/lib/attribution-queries";
import type { Contributor } from "@/lib/contributor-queries";

/**
 * Who wrote the code here — the repo-level split, and the people behind it.
 *
 * These shipped as two widgets and should not have. "72% agent-written" and
 * "Aditya: 25 commits, 72% agent" are the same question at two zooms, and
 * splitting them meant the per-person card had to repeat the headline number to
 * make sense on its own, while the repo-level card had to carry an area
 * breakdown that the per-person rows already implied. Merged, each half does
 * the job the other was duplicating: the number states the situation, the rows
 * say who it is made of.
 */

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

export function AttributionWidget({
  stats,
  contributors,
  rangeLabel,
}: {
  stats: AttributionStats;
  contributors: Contributor[];
  rangeLabel: string;
}) {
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
              {/* Agent names ride the same line rather than taking their own.
                  "Claude (18)" beside "18 verified" is one sentence, and after
                  the merge this card had two rows spending themselves on the
                  same fact. */}
              {stats.agents.length > 0 && (
                <span className="text-muted-faint">{stats.agents.map((a) => `${a.name} (${a.count})`).join(", ")}</span>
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



          {contributors.length > 0 && (
            <div className="mt-3 border-t border-border pt-2.5">
              {contributors.map((c) => {
                const share = c.commits === 0 ? 0 : Math.round((c.agentCommits / c.commits) * 100);
                return (
                  <div key={c.login} className="flex items-center gap-2.5 py-1">
                    {c.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- GitHub avatar, external host
                      <img src={c.avatarUrl} alt="" className="h-5 w-5 shrink-0 rounded-full object-cover" />
                    ) : (
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-[8px] font-semibold text-muted">
                        {c.login.slice(0, 2).toUpperCase()}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate text-xs text-foreground">{c.name ?? c.login}</span>
                    {/* Per-person agent share, which is the column that makes
                        this a Branchlume widget rather than a commit-count
                        leaderboard any Git host already shows. */}
                    {c.agentCommits > 0 && (
                      <span
                        className="shrink-0 text-[11px] tabular-nums"
                        style={{ color: "var(--branch-violet)" }}
                        title={
                          c.agentVerified === c.agentCommits
                            ? "Every agent commit stated it — a trailer or a known agent identity"
                            : `${c.agentVerified} of ${c.agentCommits} stated it; the rest were deduced from cadence`
                        }
                      >
                        {share}% agent
                      </span>
                    )}
                    <span className="w-14 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted-faint">
                      {c.commits}
                    </span>
                    <span className="w-14 shrink-0 truncate text-right text-[11px] text-muted-faint">
                      {relativeTime(c.lastActive)}
                    </span>
                  </div>
                );
              })}
            </div>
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
