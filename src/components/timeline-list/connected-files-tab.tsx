"use client";

import { useEffect, useState } from "react";
import type { ConnectedResponse } from "@/app/api/repos/[id]/commits/[sha]/connected/route";

/**
 * Files this commit's files have historically changed alongside
 * (AI-FEATURES.md feature 3).
 *
 * Rendered entirely in the "computed" register — no sparkle, no accent
 * hairline, no model. Every number is counted from the repository's own
 * history, so it is stated as fact and needs no hedging. The one judgement on
 * the page (the test gap) is worded as "worth reviewing" and nothing stronger.
 *
 * The framing matters as much as the data: this is co-change history, NOT an
 * import graph. The copy says "changed alongside" everywhere, never "depends
 * on", because the second would be a claim the data cannot support.
 */
export function ConnectedFilesTab({
  repoId,
  owner,
  repoName,
  sha,
}: {
  repoId: string;
  owner: string;
  repoName: string;
  sha: string;
}) {
  const [data, setData] = useState<ConnectedResponse | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const res = await fetch(`/api/repos/${repoId}/commits/${sha}/connected`, { signal: controller.signal });
        if (!res.ok) throw new Error("failed");
        const body = (await res.json()) as ConnectedResponse;
        if (!controller.signal.aborted) setData(body);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        if (!controller.signal.aborted) setError(true);
      }
    };
    void load();
    return () => controller.abort();
  }, [repoId, sha]);

  const fileUrl = (path: string) => `https://github.com/${owner}/${repoName}/blob/${sha}/${path}`;

  if (error) {
    return (
      <p className="rounded-lg px-3 py-2 text-xs" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
        Could not load connected files.
      </p>
    );
  }

  if (!data) {
    return (
      <div className="animate-pulse space-y-2">
        <div className="h-3 w-2/3 rounded bg-surface-sunken" />
        <div className="h-3 w-full rounded bg-surface-sunken" />
        <div className="h-3 w-4/5 rounded bg-surface-sunken" />
      </div>
    );
  }

  // "Not recorded yet" is deliberately not the same message as "nothing is
  // coupled" — see the route. File history fills in as the repo syncs.
  if (data.pending) {
    return (
      <p className="py-2 text-xs leading-relaxed text-muted">
        This commit&rsquo;s file history hasn&rsquo;t been recorded yet. It fills in as the repository syncs, a few
        commits at a time.
      </p>
    );
  }

  return (
    <>
      <div>
        <h4 className="text-[9.5px] font-medium uppercase tracking-[0.13em] text-muted-faint">
          Changed here &middot; {data.changed.length}
        </h4>
        <ul className="mt-2 space-y-1">
          {data.changed.map((path) => (
            <li key={path}>
              <a
                href={fileUrl(path)}
                target="_blank"
                rel="noreferrer noopener"
                className="block truncate font-mono text-[11px] text-foreground hover:text-accent-ink dark:hover:text-accent"
                title={path}
              >
                {path}
              </a>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-5">
        <h4 className="text-[9.5px] font-medium uppercase tracking-[0.13em] text-muted-faint">
          Usually changes alongside
        </h4>
        {data.coupled.length === 0 ? (
          <p className="mt-2 text-xs text-muted">
            Nothing else in this repository has a history of changing with these files.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {data.coupled.map((c) => (
              <li key={c.path} className="flex items-baseline justify-between gap-3">
                <a
                  href={fileUrl(c.path)}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="min-w-0 truncate font-mono text-[11px] text-muted hover:text-accent-ink dark:hover:text-accent"
                  title={c.path}
                >
                  {c.path}
                </a>
                {/* The denominator is shown, not just the count: "5 of 6" and
                    "5 of 40" are very different claims, and hiding the second
                    number would let a weak signal read as a strong one. */}
                <span className="shrink-0 tabular-nums font-mono text-[10px] text-muted-faint">
                  {c.together} of {c.outOf}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {data.testGap && (
        <div className="mt-5 rounded-lg border border-dashed p-3" style={{ borderColor: "var(--warning)" }}>
          <span
            className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
            style={{ backgroundColor: "var(--warning-soft)", color: "var(--warning)" }}
          >
            Worth reviewing
          </span>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            {data.testGap.productionFiles} production {data.testGap.productionFiles === 1 ? "file" : "files"} changed,
            and {data.testGap.untouchedTests.length === 1 ? "a test that usually changes with them" : "tests that usually change with them"} did not.
          </p>
          <ul className="mt-1.5 space-y-0.5">
            {data.testGap.untouchedTests.map((path) => (
              <li key={path} className="truncate font-mono text-[10px] text-muted-faint" title={path}>
                {path}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-5 border-t border-border pt-2 text-[10px] leading-relaxed text-muted-faint">
        Counted from this repository&rsquo;s commit history, not from imports — these files have changed together
        before, which is not the same as depending on each other.
      </p>
    </>
  );
}
