"use client";

import { useEffect, useState } from "react";
import type { BranchCompareBody, BranchCompareFacts } from "@/lib/branch-compare";
import { InsightFeedback } from "@/components/insight-feedback";

/**
 * How a branch differs from its base (AI-FEATURES.md feature 8).
 *
 * The facts render first and always: ahead/behind, where the change lands, and
 * which files both sides have touched. That last one is the thing a reader acts
 * on, it is exact rather than probable, and it costs nothing — so it is never
 * behind a button or a plan.
 *
 * Careful wording, deliberately: "changed on both sides" and not "conflict".
 * Both sides touching a file does not mean git will fail to merge it, and
 * promising a conflict that never materialises is how a panel like this stops
 * being read.
 */

type CompareResponse = {
  facts: BranchCompareFacts;
  themes:
    | { status: "ready"; body: BranchCompareBody; model: string; generatedAt: string; insightId: string }
    | { status: "pending" }
    | { status: "failed" }
    | { status: "none"; canGenerate: boolean; reason?: "plan" | "quota" | "ai_disabled" };
};

const POLL_MS = 3000;

function Sparkle() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden className="shrink-0">
      <path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z" />
    </svg>
  );
}

/** Theme badges cycle the branch palette — distinct from each other, and never semantic (these are areas, not severities). */
const THEME_COLORS = [
  "var(--branch-indigo)",
  "var(--branch-cyan)",
  "var(--branch-rose)",
  "var(--branch-green)",
];

export function BranchComparePanel({
  repoId,
  owner,
  repoName,
  branch,
}: {
  repoId: string;
  owner: string;
  repoName: string;
  branch: string;
}) {
  const [data, setData] = useState<CompareResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  const url = `/api/repos/${repoId}/compare?branch=${encodeURIComponent(branch)}`;
  const polling = data?.themes.status === "pending";

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? "failed");
        }
        const body = (await res.json()) as CompareResponse;
        if (!controller.signal.aborted) setData(body);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        if (!controller.signal.aborted) setError((err as Error).message || "Could not compare this branch.");
      }
    };
    void load();
    const timer = polling ? setInterval(load, POLL_MS) : null;
    return () => {
      controller.abort();
      if (timer) clearInterval(timer);
    };
  }, [url, polling, reloads]);

  const generate = async () => {
    setError(null);
    setData((d) => (d ? { ...d, themes: { status: "pending" } } : d));
    const res = await fetch(url, { method: "POST" });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? "Could not start generating.");
      setReloads((n) => n + 1);
    }
  };

  if (error) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-4">
        <p className="rounded-lg px-3 py-2 text-xs" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
          {error}
        </p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="animate-pulse space-y-2 rounded-2xl border border-border bg-surface p-4">
        <div className="h-3 w-2/3 rounded bg-surface-sunken" />
        <div className="h-3 w-full rounded bg-surface-sunken" />
        <div className="h-3 w-4/5 rounded bg-surface-sunken" />
      </div>
    );
  }

  const { facts, themes } = data;
  const fileUrl = (path: string) => `https://github.com/${owner}/${repoName}/blob/${branch}/${path}`;

  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-mono text-xs text-muted">{facts.baseRef}</span>
        <span className="text-muted-faint">&#8644;</span>
        <span className="font-mono text-xs text-foreground">{facts.branch}</span>
      </div>
      <p className="mt-1 text-[11px] text-muted-faint">
        <span className="tabular-nums">{facts.aheadBy}</span> ahead &middot;{" "}
        <span className="tabular-nums">{facts.behindBy}</span> behind
        {/* The file count is dropped once merged — "0 files changed" sitting
            above "nothing left to compare" says the same thing twice, and the
            zero reads like a failure rather than a consequence. */}
        {!facts.alreadyMerged && (
          <>
            {" "}&middot; <span className="tabular-nums">{facts.branchFiles.length}</span>{" "}
            {facts.branchFiles.length === 1 ? "file" : "files"} changed
          </>
        )}
      </p>

      {facts.alreadyMerged ? (
        <p className="mt-4 text-xs leading-relaxed text-muted">
          This branch has already landed on <code className="font-mono text-foreground">{facts.baseRef}</code>, so
          there is nothing left to compare.{" "}
          {facts.behindBy > 0 && (
            <>
              <span className="tabular-nums">{facts.behindBy}</span>{" "}
              {facts.behindBy === 1 ? "commit has" : "commits have"} landed since.
            </>
          )}
        </p>
      ) : (
      <>
      {themes.status === "ready" && themes.body.themes.length > 0 && (
        <div className="mt-4 border-l-2 pl-3" style={{ borderColor: "var(--accent)" }}>
          <div
            className="flex items-center gap-1.5 text-[9.5px] font-medium uppercase tracking-[0.13em]"
            style={{ color: "var(--muted-faint)" }}
          >
            <span style={{ color: "var(--accent)" }}>
              <Sparkle />
            </span>
            What&rsquo;s different
          </div>
          <div className="mt-2 flex flex-col gap-2">
            {themes.body.themes.map((t, i) => (
              <div key={`${t.label}-${i}`}>
                <span
                  className="rounded px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide"
                  style={{
                    color: THEME_COLORS[i % THEME_COLORS.length],
                    backgroundColor: `color-mix(in srgb, ${THEME_COLORS[i % THEME_COLORS.length]} 14%, transparent)`,
                  }}
                >
                  {t.label}
                </span>
                <span className="ml-2 text-xs text-foreground">{t.summary}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {themes.status === "pending" && (
        <div className="mt-4 flex items-center gap-2 text-sm text-muted">
          <span className="h-2 w-2 animate-pulse rounded-full" style={{ backgroundColor: "var(--info)" }} />
          Grouping the changes…
        </div>
      )}

      {themes.status === "failed" && (
        <button
          type="button"
          onClick={generate}
          className="mt-4 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
        >
          Grouping failed &mdash; try again
        </button>
      )}

      {themes.status === "none" && (
        <div className="mt-4">
          <p className="text-xs leading-relaxed text-muted">
            {themes.reason === "ai_disabled"
              ? "AI insights are switched off for this repo."
              : themes.reason === "plan"
                ? "Grouping these changes into themes is a Pro feature — the comparison below is free on every plan."
                : themes.reason === "quota"
                  ? "You've used every comparison in your plan this month. The comparison below is still here."
                  : "Group these changes into a few themes."}
          </p>
          {themes.canGenerate && (
            <button
              type="button"
              onClick={generate}
              className="mt-2 rounded-lg px-3 py-1.5 text-xs font-medium text-white"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Summarize the difference
            </button>
          )}
        </div>
      )}

      {/* Computed: the decision-relevant half, on every plan. */}
      <div className="mt-5">
        <h4 className="text-[9.5px] font-medium uppercase tracking-[0.13em] text-muted-faint">
          Changed on both sides &middot; {facts.overlapping.length}
        </h4>
        {facts.overlapping.length === 0 ? (
          <p className="mt-2 text-xs text-muted">
            Nothing this branch touched has also changed on {facts.baseRef} since they diverged.
          </p>
        ) : (
          <>
            <ul className="mt-2 space-y-1">
              {facts.overlapping.slice(0, 8).map((path) => (
                <li key={path}>
                  <a
                    href={fileUrl(path)}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="block truncate font-mono text-[11px] hover:text-accent-ink dark:hover:text-accent"
                    style={{ color: "var(--warning)" }}
                    title={path}
                  >
                    {path}
                  </a>
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-[10px] leading-relaxed text-muted-faint">
              Both branches have edited {facts.overlapping.length === 1 ? "this file" : "these files"} since they
              diverged. That is not a guarantee of a merge conflict, just where one would come from.
            </p>
          </>
        )}
      </div>

      </>
      )}

      {themes.status === "ready" && (
        <div className="mt-4 flex items-start justify-between gap-3 border-t border-border pt-2 font-mono text-[10px] text-muted-faint">
          <span className="truncate pt-0.5">{themes.model}</span>
          <InsightFeedback insightId={themes.insightId} />
        </div>
      )}

      {!facts.alreadyMerged && facts.areas.length > 0 && (
        <p className="mt-4 border-t border-border pt-2 text-[11px] text-muted-faint">
          Concentrated in{" "}
          {facts.areas.map((a, i) => (
            <span key={a.area}>
              {i > 0 && (i === facts.areas.length - 1 ? " and " : ", ")}
              <code className="font-mono text-foreground">{a.area}</code>{" "}
              <span className="tabular-nums">({a.files})</span>
            </span>
          ))}
          .
        </p>
      )}
    </div>
  );
}
