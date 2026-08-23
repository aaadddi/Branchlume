import Link from "next/link";
import { WidgetCard } from "@/components/dashboard/widget-card";
import type { Anomaly } from "@/lib/anomalies";

/**
 * Unusually large changes (AI-FEATURES.md feature 10).
 *
 * Rendered entirely in the computed register — no sparkle, no accent hairline,
 * no "generate" button — because every number on it is counted rather than
 * inferred. The comparison bar is the whole design: "4.2x larger" is an
 * abstraction, two bars against each other is the fact.
 */
export function AnomalyWidget({ anomalies }: { anomalies: Anomaly[] }) {
  return (
    <WidgetCard
      title="Unusual changes"
      color="var(--branch-gold)"
      icon={
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M3 17l5-6 4 4 5-8 4 5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      }
    >
      {anomalies.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">
          Nothing out of the ordinary in the last month — recent pull requests are all close to their repo&rsquo;s
          usual size.
        </p>
      ) : (
        anomalies.map((a) => (
          <div key={`${a.repoId}-${a.prNumber}`} className="border-t border-border py-3 first:border-t-0 first:pt-1">
            <div className="flex items-baseline justify-between gap-3">
              <Link
                href={`/repos/${a.repoId}`}
                className="min-w-0 truncate text-sm font-medium text-foreground hover:text-accent-ink dark:hover:text-accent"
              >
                {a.title}
              </Link>
              <a
                href={`https://github.com/${a.owner}/${a.name}/pull/${a.prNumber}`}
                target="_blank"
                rel="noreferrer noopener"
                className="shrink-0 font-mono text-[11px] text-muted-faint hover:text-accent-ink dark:hover:text-accent"
              >
                #{a.prNumber}
              </a>
            </div>
            <p className="mt-0.5 truncate text-xs text-muted-faint">
              {a.owner}/{a.name}
            </p>

            <p className="mt-2 text-xs text-muted">
              <span className="font-semibold tabular-nums" style={{ color: "var(--warning)" }}>
                {a.ratio}&times;
              </span>{" "}
              larger than this repo&rsquo;s typical pull request.
            </p>

            {/* Both bars, always. Showing only the multiple would hide whether
                the baseline is 3 files or 300, which is most of the meaning. */}
            <div className="mt-2 flex flex-col gap-1.5">
              <Bar label="This PR" value={a.changedFiles} max={a.changedFiles} color="var(--warning)" />
              <Bar label="Typical" value={a.medianFiles} max={a.changedFiles} color="var(--border-strong)" />
            </div>

            {a.areas.length > 0 && (
              <p className="mt-2 text-xs text-muted">
                Concentrated in{" "}
                {a.areas.map((area, i) => (
                  <span key={area.area}>
                    {i > 0 && (i === a.areas.length - 1 ? " and " : ", ")}
                    <code className="font-mono text-[11px] text-foreground">{area.area}</code>{" "}
                    <span className="tabular-nums text-muted-faint">({area.files})</span>
                  </span>
                ))}
                .
              </p>
            )}
          </div>
        ))
      )}
    </WidgetCard>
  );
}

function Bar({
  label,
  value,
  max,
  color,
}: {
  label: string;
  value: number;
  max: number;
  color: string;
}) {
  const pct = max > 0 ? Math.max(2, (value / max) * 100) : 0;
  return (
    <div className="grid grid-cols-[54px_1fr_auto] items-center gap-2 text-[11px] text-muted-faint">
      <span>{label}</span>
      <span className="h-1.5 overflow-hidden rounded-full bg-surface-sunken">
        <span className="block h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
      </span>
      <span className="tabular-nums">
        {value} {value === 1 ? "file" : "files"}
      </span>
    </div>
  );
}
