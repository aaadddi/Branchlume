import Link from "next/link";
import { WidgetCard } from "@/components/dashboard/widget-card";
import type { DigestCard } from "@/lib/digest-queries";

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

/**
 * Deterministic flags only (lib/risk-signals.ts) — no LLM explanation layer
 * yet (ROADMAP.md R3: "the model reads only what a rule already flagged").
 * What ships here is "this is the kind of change that causes incidents," not
 * "here's specifically what breaks" — a real, cheaper first step, not the
 * full roadmap item.
 */
export function RiskWidget({ digests }: { digests: DigestCard[] }) {
  const flagged = digests.filter((d) => d.riskFlags.length > 0);
  const totalFlags = flagged.reduce((n, d) => n + d.riskFlags.length, 0);

  return (
    <WidgetCard title="Needs your eyes" color="var(--danger)" icon={<ShieldIcon />}>
      {digests.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">Turn on AI digests to get risk flags on migrations, auth changes, and more.</p>
      ) : flagged.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">Nothing flagged in this window.</p>
      ) : (
        <>
          <p className="mb-1 text-xs text-muted-faint">
            {totalFlags} flag{totalFlags === 1 ? "" : "s"} across {flagged.length} repo{flagged.length === 1 ? "" : "s"} — rule-based
            checks on what changed, not an AI review
          </p>
          <SeverityLegend />
          {flagged.map((d) => {
            const repoUrl = `https://github.com/${d.owner}/${d.name}`;
            return (
              <div key={d.repoId} className="border-t border-border py-2.5 first:border-t-0 first:pt-0">
                <Link href={`/repos/${d.repoId}`} className="font-mono text-xs text-muted-faint hover:text-accent">
                  {d.owner}/{d.name}
                </Link>
                <ul className="mt-1.5 space-y-1">
                  {d.riskFlags.map((f) => (
                    <li key={f.rule} className="flex items-start gap-1.5 text-sm">
                      <span
                        className={`mt-[3px] h-1.5 w-1.5 shrink-0 rounded-full ${f.severity === "high" ? "bg-danger" : "bg-warning"}`}
                        title={f.severity === "high" ? "High severity" : "Medium severity"}
                      />
                      <span className="text-foreground">
                        {f.label}
                        {f.files.length > 0 && (
                          <span className="ml-1 font-mono text-[11px] text-muted-faint">
                            {f.files.slice(0, 2).map((file, i) => (
                              <span key={file}>
                                {i > 0 && ", "}
                                {d.headSha ? (
                                  <a
                                    href={`${repoUrl}/blob/${d.headSha}/${file}`}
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
                            {f.files.length > 2 ? ` +${f.files.length - 2}` : ""}
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </>
      )}
    </WidgetCard>
  );
}
