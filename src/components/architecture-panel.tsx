"use client";

import { useEffect, useState } from "react";
import type { ArchitectureBody, Milestone } from "@/lib/architecture";
import { InsightFeedback } from "@/components/insight-feedback";

/**
 * How this repository's shape changed (AI-FEATURES.md feature 5).
 *
 * Two registers, as everywhere else. The eras are the model's grouping and
 * carry the accent hairline. The milestones below are counted from the repo's
 * own history and are rendered plainly — they are also the check: every
 * component named in an era should be traceable to a dated milestone, and the
 * reader can verify that without leaving the page.
 *
 * Showing the milestones rather than programmatically enforcing that link is
 * deliberate. "Worker Service" and "a second deployable service, containerized
 * separately" are the same thing, and a string check would reject the
 * paraphrase while a reader would not.
 */

type ArchResponse = {
  milestones: Milestone[];
  eras:
    | { status: "ready"; body: ArchitectureBody; model: string; generatedAt: string; insightId: string }
    | { status: "pending" }
    | { status: "failed" }
    | { status: "none"; canGenerate: boolean; reason?: "plan" | "quota" | "ai_disabled" | "insufficient" };
};

const POLL_MS = 3000;

function Sparkle() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden className="shrink-0">
      <path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z" />
    </svg>
  );
}

const ERA_COLORS = ["var(--branch-blue)", "var(--branch-violet)", "var(--branch-cyan)", "var(--branch-teal)"];

export function ArchitecturePanel({ repoId, owner, repoName }: { repoId: string; owner: string; repoName: string }) {
  const [data, setData] = useState<ArchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  const url = `/api/repos/${repoId}/architecture`;
  const polling = data?.eras.status === "pending";

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error("failed");
        const body = (await res.json()) as ArchResponse;
        if (!controller.signal.aborted) setData(body);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        if (!controller.signal.aborted) setError("Could not load this repository's structural history.");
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
    setData((d) => (d ? { ...d, eras: { status: "pending" } } : d));
    const res = await fetch(url, { method: "POST" });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? "Could not start generating.");
      setReloads((n) => n + 1);
    }
  };

  if (error) {
    return (
      <p className="rounded-lg px-3 py-2 text-sm" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
        {error}
      </p>
    );
  }

  if (!data) {
    return (
      <div className="animate-pulse space-y-2">
        <div className="h-4 w-2/3 rounded bg-surface-sunken" />
        <div className="h-4 w-full rounded bg-surface-sunken" />
        <div className="h-4 w-4/5 rounded bg-surface-sunken" />
      </div>
    );
  }

  const { milestones, eras } = data;

  return (
    <>
      {eras.status === "ready" && (
        <section className="rounded-2xl border border-border bg-surface p-5">
          <div className="border-l-2 pl-3" style={{ borderColor: "var(--accent)" }}>
            <div
              className="flex items-center gap-1.5 text-[9.5px] font-medium uppercase tracking-[0.13em]"
              style={{ color: "var(--muted-faint)" }}
            >
              <span style={{ color: "var(--accent)" }}>
                <Sparkle />
              </span>
              How the shape changed
            </div>
            <p className="mt-1.5 text-sm leading-relaxed">{eras.body.narrative}</p>
          </div>

          <ol className="mt-5 flex flex-col gap-4">
            {eras.body.versions.map((era, i) => {
              const color = ERA_COLORS[i % ERA_COLORS.length];
              const isLast = i === eras.body.versions.length - 1;
              return (
                <li key={`${era.label}-${i}`} className="relative pl-6">
                  <span
                    className="absolute left-[3px] top-[6px] h-[9px] w-[9px] rounded-full"
                    style={{ backgroundColor: color, boxShadow: "0 0 0 3px var(--surface)" }}
                  />
                  {!isLast && (
                    <span
                      className="absolute bottom-[-1rem] left-[6.5px] top-[15px] w-[1.5px] rounded-full"
                      style={{ backgroundColor: `color-mix(in srgb, ${color} 45%, transparent)` }}
                    />
                  )}
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono text-xs font-semibold" style={{ color }}>
                      {era.label}
                    </span>
                    <span className="font-mono text-[11px] text-muted-faint">{era.period}</span>
                  </div>

                  {/* The stack, in request order. Arrows rather than a drawn
                      diagram: the model gives an ordered list, and inventing
                      edges it did not state would be drawing a claim nobody
                      made. */}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                    {era.components.map((c, j) => (
                      <span key={`${c}-${j}`} className="flex items-center gap-1.5">
                        {j > 0 && <span className="text-muted-faint">&rarr;</span>}
                        <span
                          className="rounded-md px-2 py-0.5 text-[11px]"
                          style={{
                            backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`,
                            color: "var(--foreground)",
                          }}
                        >
                          {c}
                        </span>
                      </span>
                    ))}
                  </div>

                  <p className="mt-1.5 text-xs leading-relaxed text-muted">{era.note}</p>
                </li>
              );
            })}
          </ol>

          <div className="mt-5 flex items-start justify-between gap-3 border-t border-border pt-2 font-mono text-[10px] text-muted-faint">
            <span className="truncate pt-0.5">{eras.model}</span>
            <InsightFeedback insightId={eras.insightId} />
          </div>
        </section>
      )}

      {eras.status === "pending" && (
        <div className="flex items-center gap-2 rounded-2xl border border-border bg-surface p-5 text-sm text-muted">
          <span className="h-2 w-2 animate-pulse rounded-full" style={{ backgroundColor: "var(--info)" }} />
          Reading this repository&rsquo;s structural history…
        </div>
      )}

      {eras.status === "failed" && (
        <div className="rounded-2xl border border-border bg-surface p-5">
          <p className="text-sm" style={{ color: "var(--danger)" }}>
            Generating the architecture view failed.
          </p>
          <button
            type="button"
            onClick={generate}
            className="mt-3 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
          >
            Try again
          </button>
        </div>
      )}

      {eras.status === "none" && (
        <div className="rounded-2xl border border-border bg-surface p-5">
          <p className="text-sm leading-relaxed text-muted">
            {eras.reason === "insufficient"
              ? "Not enough structural history yet to show how this architecture changed — this fills in as the repository syncs."
              : eras.reason === "ai_disabled"
                ? "AI insights are switched off for this repo."
                : eras.reason === "plan"
                  ? "Grouping this history into eras is a Pro feature — the milestones below are free on every plan."
                  : eras.reason === "quota"
                    ? "You've used your architecture generations this month. The milestones below are still here."
                    : "Group these structural milestones into eras and describe how the shape changed."}
          </p>
          {eras.canGenerate && (
            <button
              type="button"
              onClick={generate}
              className="mt-3 rounded-lg px-3 py-1.5 text-xs font-medium text-white"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Show how it evolved
            </button>
          )}
        </div>
      )}

      <section className="mt-5 rounded-2xl border border-border bg-surface p-5">
        <h2 className="text-[9.5px] font-medium uppercase tracking-[0.13em] text-muted-faint">
          Structural milestones &middot; {milestones.length}
        </h2>
        <p className="mt-1 text-xs text-muted">
          The first commit that introduced each part, counted from this repository&rsquo;s history.
        </p>

        {milestones.length === 0 ? (
          <p className="mt-3 text-sm text-muted-faint">
            No file history recorded yet. It fills in a few commits at a time as the repository syncs.
          </p>
        ) : (
          <ul className="mt-3 flex flex-col gap-1.5">
            {milestones.map((m) => (
              <li key={`${m.what}-${m.sha}`} className="grid grid-cols-[76px_minmax(0,1fr)_auto] items-baseline gap-3">
                <span className="font-mono text-[11px] tabular-nums text-muted-faint">{m.at.slice(0, 10)}</span>
                <span className="text-xs text-foreground">{m.what}</span>
                <a
                  href={`https://github.com/${owner}/${repoName}/commit/${m.sha}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  title={m.path}
                  className="truncate font-mono text-[10px] text-muted-faint hover:text-accent-ink dark:hover:text-accent"
                >
                  {m.path.length > 30 ? `…${m.path.slice(-29)}` : m.path}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
