import Link from "next/link";
import { WidgetCard } from "@/components/dashboard/widget-card";
import type { DigestCard } from "@/lib/digest-queries";
import { DIGEST_PERIODS, DIGEST_PERIOD_LABELS, type DigestPeriod } from "@/lib/digest";

function DigestIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M12 3v3M12 18v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M3 12h3M18 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
      <circle cx="12" cy="12" r="3.2" />
    </svg>
  );
}

function Chevron() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      className="shrink-0 text-muted-faint transition-transform duration-150 group-open:rotate-90"
      aria-hidden
    >
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

function RepoDigest({ digest, generateAction }: { digest: DigestCard; generateAction: (formData: FormData) => void }) {
  const scope = digest.branch ? `branch summary` : DIGEST_PERIOD_LABELS[digest.period];

  return (
    <div className="border-t border-border py-4 first:border-t-0 first:pt-1">
      <div className="mb-2 flex items-center justify-between gap-3">
        <Link href={`/repos/${digest.repoId}`} className="truncate font-mono text-xs text-muted-faint hover:text-accent">
          {digest.owner}/{digest.name}
          {digest.branch && <span className="text-foreground"> @ {digest.branch}</span>}
        </Link>
        <form action={generateAction}>
          <input type="hidden" name="repoId" value={digest.repoId} />
          {digest.branch ? (
            <input type="hidden" name="branch" value={digest.branch} />
          ) : (
            <input type="hidden" name="period" value={digest.period} />
          )}
          <button
            type="submit"
            className="shrink-0 rounded-lg border border-border px-2.5 py-1 text-[11px] text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
          >
            {digest.status === "ready" ? "Regenerate" : "Generate"}
          </button>
        </form>
      </div>

      {digest.status === "pending" && (
        <p className="text-sm text-muted-faint">No digest for this {digest.branch ? "branch" : "window"} yet — generating one runs in the background.</p>
      )}
      {digest.status === "empty" && (
        <p className="text-sm text-muted-faint">
          {digest.branch ? "This branch has no commits to summarize." : `Nothing landed in the last ${DIGEST_PERIOD_LABELS[digest.period]}.`}
        </p>
      )}
      {digest.status === "failed" && (
        <p className="text-sm text-danger">Couldn&rsquo;t generate this digest{digest.error ? `: ${digest.error}` : "."}</p>
      )}

      {digest.status === "ready" && digest.body && (
        <div>
          <p className="text-sm font-medium leading-snug text-foreground">{digest.body.headline}</p>
          <p className="mt-0.5 text-xs text-muted-faint">
            {digest.commitCount} commit{digest.commitCount === 1 ? "" : "s"} · {digest.body.narratives.length} topic
            {digest.body.narratives.length === 1 ? "" : "s"} · {scope}
          </p>

          {/* Topics collapsed to one line each. The point of this widget is to
              replace a wall of commits with something scannable — rendering
              every summary up front just rebuilds the wall. <details> rather
              than client state: no JS, no hydration, and it stays a Server
              Component. */}
          <ul className="mt-3 space-y-0.5">
            {digest.body.narratives.map((n, i) => (
              <li key={i}>
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg py-1.5 pl-1 pr-2 hover:bg-surface-sunken [&::-webkit-details-marker]:hidden">
                    <Chevron />
                    <span className="min-w-0 flex-1 truncate text-sm text-foreground">{n.title}</span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-faint">{n.commitShas.length}</span>
                  </summary>
                  <div className="pb-2 pl-[22px] pr-2 pt-0.5">
                    <p className="text-sm leading-relaxed text-muted">{n.summary}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-faint">
                      {n.commitShas.slice(0, 4).map((sha) => (
                        <span key={sha} className="font-mono">
                          {sha.slice(0, 7)}
                        </span>
                      ))}
                      {n.commitShas.length > 4 && <span>+{n.commitShas.length - 4}</span>}
                      {n.files.length > 0 && <span className="truncate">· {n.files.slice(0, 3).join(", ")}</span>}
                    </div>
                  </div>
                </details>
              </li>
            ))}
          </ul>

          {digest.body.minorNote && <p className="mt-2 pl-1 text-xs text-muted-faint">{digest.body.minorNote}</p>}
        </div>
      )}
    </div>
  );
}

function PeriodTabs({ period, basePath }: { period: DigestPeriod; basePath: string }) {
  return (
    <div className="flex gap-0.5 rounded-lg border border-border p-0.5">
      {DIGEST_PERIODS.map((p) => (
        <Link
          key={p}
          href={`${basePath}?digest=${p}`}
          scroll={false}
          className={`rounded-md px-2 py-1 text-[11px] font-medium ${
            p === period ? "bg-surface-sunken text-foreground" : "text-muted-faint hover:text-muted"
          }`}
        >
          {p}
        </Link>
      ))}
    </div>
  );
}

export function DigestWidget({
  digests,
  generateAction,
  period,
  basePath = "/dashboard",
  branchPicker,
}: {
  digests: DigestCard[];
  generateAction: (formData: FormData) => void;
  period: DigestPeriod;
  /** Where PeriodTabs links back to — defaults to the dashboard; the repo page passes its own path. */
  basePath?: string;
  /** Repo-page only: a <select> for switching between the repo-wide digest and a specific branch's summary. */
  branchPicker?: React.ReactNode;
}) {
  // A branch-scoped card has no "period" — time windows don't apply to a
  // fixed base->head diff, so the tabs would just be confusing dead controls.
  const showPeriodTabs = !branchPicker || !digests.some((d) => d.branch);

  return (
    <WidgetCard
      title={digests.find((d) => d.branch)?.branch ? "Branch summary" : "While you were away"}
      color="var(--branch-violet)"
      icon={<DigestIcon />}
      action={
        <div className="flex items-center gap-2">
          {branchPicker}
          {showPeriodTabs && <PeriodTabs period={period} basePath={basePath} />}
        </div>
      }
    >
      {digests.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">
          No repos have AI digests turned on yet. Enable one in{" "}
          <Link href="/manage-repos" className="text-accent hover:underline">
            Manage repos
          </Link>
          .
        </p>
      ) : (
        digests.map((d) => <RepoDigest key={`${d.repoId}-${d.branch ?? ""}`} digest={d} generateAction={generateAction} />)
      )}
    </WidgetCard>
  );
}
