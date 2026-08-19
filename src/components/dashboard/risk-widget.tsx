import Link from "next/link";
import { WidgetCard } from "@/components/dashboard/widget-card";
import { RiskFlagCheckbox } from "@/components/dashboard/risk-flag-checkbox";
import type { DigestCard } from "@/lib/digest-queries";
import type { RiskFlag } from "@/lib/digest";

function ShieldIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" />
      <path d="M12 8v5M12 16h.01" />
    </svg>
  );
}

/** What the colored dot means — spelled out once rather than left for the reader to guess from color alone. */
function SeverityLegend() {
  return (
    <div className="mb-2.5 flex items-center gap-3 text-[11px] text-muted-faint">
      <span className="flex items-center gap-1">
        <span className="h-1.5 w-1.5 rounded-full bg-danger" />
        High
      </span>
      <span className="flex items-center gap-1">
        <span className="h-1.5 w-1.5 rounded-full bg-warning" />
        Medium
      </span>
    </div>
  );
}

function FlagLabel({ flag, repoUrl, headSha }: { flag: RiskFlag; repoUrl: string; headSha: string | null }) {
  return (
    <span className="text-foreground">
      {flag.label}
      {flag.files.length > 0 && (
        <span className="ml-1 font-mono text-[11px] text-muted-faint">
          {flag.files.slice(0, 2).map((file, i) => (
            <span key={file}>
              {i > 0 && ", "}
              {headSha ? (
                <a
                  href={`${repoUrl}/blob/${headSha}/${file}`}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-accent hover:underline"
                  title={`View ${file} on GitHub`}
                >
                  {file}
                </a>
              ) : (
                file
              )}
            </span>
          ))}
          {flag.files.length > 2 ? ` +${flag.files.length - 2}` : ""}
        </span>
      )}
    </span>
  );
}

function RepoRiskFlags({
  digest,
  toggleAction,
}: {
  digest: DigestCard;
  toggleAction: (digestId: string, rule: string, reviewed: boolean) => Promise<void>;
}) {
  const repoUrl = `https://github.com/${digest.owner}/${digest.name}`;
  const reviewedSet = new Set(digest.reviewedRules);
  const active = digest.riskFlags.filter((f) => !reviewedSet.has(f.rule));
  const reviewed = digest.riskFlags.filter((f) => reviewedSet.has(f.rule));

  // Checkboxes need a real digest row to attach a review to — shouldn't
  // happen in practice (riskFlags only ever exists alongside a saved
  // Digest), but degrade to a plain dot rather than a checkbox that can't
  // actually submit anything.
  const digestId = digest.digestId;

  return (
    <div className="border-t border-border py-2.5 first:border-t-0 first:pt-0">
      <Link href={`/repos/${digest.repoId}`} className="font-mono text-xs text-muted-faint hover:text-accent">
        {digest.owner}/{digest.name}
      </Link>

      {active.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {active.map((f) => (
            <li key={f.rule} className="flex items-start gap-2 text-sm">
              {digestId && (
                <RiskFlagCheckbox checked={false} digestId={digestId} rule={f.rule} toggleAction={toggleAction} label={f.label} />
              )}
              <span
                className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${f.severity === "high" ? "bg-danger" : "bg-warning"}`}
                title={f.severity === "high" ? "High severity" : "Medium severity"}
              />
              <FlagLabel flag={f} repoUrl={repoUrl} headSha={digest.headSha} />
            </li>
          ))}
        </ul>
      )}

      {reviewed.length > 0 && (
        <details className="group mt-1.5">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1 text-xs text-muted-faint hover:text-muted [&::-webkit-details-marker]:hidden">
            <svg
              width="10"
              height="10"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              className="shrink-0 transition-transform duration-150 group-open:rotate-90"
              aria-hidden
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
            {reviewed.length} reviewed
          </summary>
          <ul className="mt-1 space-y-1 pl-[15px]">
            {reviewed.map((f) => (
              <li key={f.rule} className="flex items-start gap-2 text-sm opacity-60">
                {digestId && (
                  <RiskFlagCheckbox checked={true} digestId={digestId} rule={f.rule} toggleAction={toggleAction} label={f.label} />
                )}
                <span
                  className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${f.severity === "high" ? "bg-danger" : "bg-warning"}`}
                />
                <span className="line-through decoration-muted-faint">
                  <FlagLabel flag={f} repoUrl={repoUrl} headSha={digest.headSha} />
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * Deterministic flags only (lib/risk-signals.ts) — no LLM explanation layer
 * yet (ROADMAP.md R3: "the model reads only what a rule already flagged").
 * What ships here is "this is the kind of change that causes incidents," not
 * "here's specifically what breaks" — a real, cheaper first step, not the
 * full roadmap item.
 *
 * Checking a flag is per-user (RiskFlagReview) and per-digest — it survives
 * a Regenerate of the same window (same row) but a genuinely new digest
 * window starts every flag unreviewed again, on purpose.
 */
export function RiskWidget({
  digests,
  toggleAction,
}: {
  digests: DigestCard[];
  toggleAction: (digestId: string, rule: string, reviewed: boolean) => Promise<void>;
}) {
  const flagged = digests.filter((d) => d.riskFlags.length > 0);
  const totalActive = flagged.reduce((n, d) => n + d.riskFlags.filter((f) => !d.reviewedRules.includes(f.rule)).length, 0);

  return (
    <WidgetCard title="Needs your eyes" color="var(--danger)" icon={<ShieldIcon />}>
      {digests.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">Turn on AI digests to get risk flags on migrations, auth changes, and more.</p>
      ) : flagged.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">Nothing flagged in this window.</p>
      ) : totalActive === 0 ? (
        <p className="py-2 text-sm text-muted-faint">
          All {flagged.reduce((n, d) => n + d.riskFlags.length, 0)} flags reviewed — expand a repo below to see them.
        </p>
      ) : (
        <p className="mb-1 text-xs text-muted-faint">
          {totalActive} flag{totalActive === 1 ? "" : "s"} across {flagged.length} repo{flagged.length === 1 ? "" : "s"} — rule-based
          checks on what changed, not an AI review
        </p>
      )}
      {flagged.length > 0 && <SeverityLegend />}
      {flagged.map((d) => (
        <RepoRiskFlags key={d.repoId} digest={d} toggleAction={toggleAction} />
      ))}
    </WidgetCard>
  );
}
