import { WidgetCard } from "@/components/dashboard/widget-card";
import { relativeTime } from "@/lib/format";
import type { Contributor } from "@/lib/contributor-queries";

/**
 * Who is contributing across every repo the user watches.
 *
 * The per-repo Contributors page already lists people and commit counts. This
 * exists for the column that page cannot have: how much of each person's output
 * is agent-written, and how much of THAT is stated rather than deduced. A
 * commit-count leaderboard is a thing any Git host shows; "who is shipping, and
 * with how much help" is the question this product is built to answer.
 *
 * Deterministic throughout, so it carries no AI marking and no generate button.
 */
export function ContributorsWidget({
  contributors,
  rangeLabel,
}: {
  contributors: Contributor[];
  rangeLabel: string;
}) {
  const most = Math.max(1, ...contributors.map((c) => c.commits));

  return (
    <WidgetCard
      title="Who's contributing"
      color="var(--branch-teal)"
      icon={
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="9" cy="8" r="3.2" />
          <path d="M3 19a6 6 0 0 1 12 0M16.5 5.2a3.2 3.2 0 0 1 0 5.8M18 19a6 6 0 0 0-1.8-4.3" strokeLinecap="round" />
        </svg>
      }
    >
      {contributors.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">No commits {rangeLabel}.</p>
      ) : (
        contributors.map((c) => {
          const agentPct = c.commits === 0 ? 0 : Math.round((c.agentCommits / c.commits) * 100);
          return (
            <div key={c.login} className="flex items-start gap-3 border-t border-border py-3 first:border-t-0 first:pt-1">
              {c.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- GitHub avatar, external host
                <img src={c.avatarUrl} alt="" className="mt-0.5 h-8 w-8 shrink-0 rounded-full object-cover" />
              ) : (
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-[10px] font-semibold text-muted">
                  {c.login.slice(0, 2).toUpperCase()}
                </span>
              )}

              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <a
                    href={`https://github.com/${c.login}`}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="truncate text-sm font-medium text-foreground hover:text-accent-ink dark:hover:text-accent"
                  >
                    {c.name ?? c.login}
                  </a>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-faint">
                    {c.commits} {c.commits === 1 ? "commit" : "commits"}
                  </span>
                </div>

                {/* Share of the most prolific contributor, not of the total:
                    with six people the total-share bars are all short and
                    indistinguishable, where relative bars actually rank. */}
                <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-surface-sunken">
                  <span
                    style={{
                      width: `${(c.commits / most) * 100}%`,
                      backgroundColor: "var(--branch-teal)",
                    }}
                  />
                </div>

                <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-faint">
                  {c.agentCommits > 0 && (
                    <span
                      style={{ color: "var(--branch-violet)" }}
                      title={
                        c.agentVerified === c.agentCommits
                          ? "Every agent commit stated it — a Co-Authored-By trailer or a known agent identity"
                          : `${c.agentVerified} of ${c.agentCommits} stated it; the rest were deduced from commit cadence`
                      }
                    >
                      {agentPct}% agent
                      {c.agentVerified < c.agentCommits && (
                        <span className="text-muted-faint"> ({c.agentVerified} verified)</span>
                      )}
                    </span>
                  )}
                  {c.areas.length > 0 && (
                    <span className="truncate">
                      mostly {c.areas.map((a) => <code key={a} className="font-mono">{a}</code>).reduce((prev, curr) => <>{prev}, {curr}</>)}
                    </span>
                  )}
                  <span>{relativeTime(c.lastActive)}</span>
                </p>

                {/* Only shown when it adds information. One repo is already
                    implied by the dashboard being scoped to the user's repos. */}
                {c.repos.length > 1 && (
                  <p className="mt-0.5 truncate text-[11px] text-muted-faint">across {c.repos.join(", ")}</p>
                )}
              </div>
            </div>
          );
        })
      )}
    </WidgetCard>
  );
}
