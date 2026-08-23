"use client";

import { useEffect, useState } from "react";
import type { RiskArea, RiskBand } from "@/lib/break-risk";
import { InsightFeedback } from "@/components/insight-feedback";

/**
 * What this branch might break (AI-FEATURES.md feature 12).
 *
 * Rendered in the INFERRED register throughout — dashed borders, hedged
 * wording, "worth checking" and never "will break". This is the one feature
 * whose failure mode is not a wasted click but a lost habit: a reader who is
 * warned wrongly twice stops reading warnings, including the true ones on the
 * same page.
 *
 * The signals are listed under every band, always, and they are the point. A
 * band with no visible reasons is a number asking to be trusted; a band with
 * its reasons is a claim that can be checked and dismissed.
 */

type RiskResponse = {
  areas: RiskArea[];
  clean: boolean;
  explanations:
    | { status: "ready"; model: string; generatedAt: string; insightId: string }
    | { status: "pending" }
    | { status: "failed" }
    | { status: "none"; canGenerate: boolean; reason?: "plan" | "quota" | "ai_disabled" };
};

const POLL_MS = 3000;

const BAND: Record<RiskBand, { label: string; color: string; soft: string }> = {
  high: { label: "High", color: "var(--danger)", soft: "var(--danger-soft)" },
  medium: { label: "Medium", color: "var(--warning)", soft: "var(--warning-soft)" },
  low: { label: "Low", color: "var(--muted)", soft: "var(--surface-sunken)" },
};

function Sparkle() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden className="shrink-0">
      <path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z" />
    </svg>
  );
}

export function BranchRiskPanel({ repoId, branch }: { repoId: string; branch: string }) {
  const [data, setData] = useState<RiskResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  const url = `/api/repos/${repoId}/risk?branch=${encodeURIComponent(branch)}`;
  const polling = data?.explanations.status === "pending";

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? "failed");
        }
        const body = (await res.json()) as RiskResponse;
        if (!controller.signal.aborted) setData(body);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        if (!controller.signal.aborted) setError((err as Error).message || "Could not assess this branch.");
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
    setData((d) => (d ? { ...d, explanations: { status: "pending" } } : d));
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
      </div>
    );
  }

  // Nothing flagged has to read as an answer, not an empty state. "No rule
  // matched" is information; a blank panel looks like the feature failed.
  if (data.clean) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-4">
        <p className="text-sm" style={{ color: "var(--success)" }}>
          Nothing on this branch tripped a risk rule.
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          No destructive migration, no auth or CI change, no deleted tests, and nothing that usually travels with these
          files is missing. That is not a guarantee it is safe — only that the checks found nothing to point at.
        </p>
      </div>
    );
  }

  const { areas, explanations } = data;

  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[9.5px] font-medium uppercase tracking-[0.13em]" style={{ color: "var(--warning)" }}>
          Worth reviewing before merging &middot; {areas.length}
        </h3>
      </div>

      <ul className="mt-3 flex flex-col gap-3">
        {areas.map((a) => (
          <li key={a.area} className="rounded-lg border border-dashed p-3" style={{ borderColor: BAND[a.band].color }}>
            <div className="flex flex-wrap items-baseline gap-2">
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                style={{ backgroundColor: BAND[a.band].soft, color: BAND[a.band].color }}
              >
                {BAND[a.band].label}
              </span>
              <code className="font-mono text-xs text-foreground">{a.area}</code>
              <span className="font-mono text-[10px] text-muted-faint">
                {a.changedFiles.length} {a.changedFiles.length === 1 ? "file" : "files"}
              </span>
            </div>

            {a.explanation && (
              <p className="mt-2 border-l-2 pl-2.5 text-xs leading-relaxed" style={{ borderColor: "var(--accent)" }}>
                {a.explanation}
              </p>
            )}

            {/* Always visible, never behind a toggle. These are why the band
                exists, and a band without them is a number asking to be
                trusted. */}
            <ul className="mt-2 flex flex-col gap-1">
              {a.signals.map((s, i) => (
                <li key={`${s.code}-${i}`} className="flex gap-2 text-[11px] leading-relaxed text-muted">
                  <span className="mt-[6px] h-1 w-1 shrink-0 rounded-full" style={{ backgroundColor: BAND[a.band].color }} />
                  {s.detail}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>

      {explanations.status === "pending" && (
        <div className="mt-3 flex items-center gap-2 text-xs text-muted">
          <span className="h-2 w-2 animate-pulse rounded-full" style={{ backgroundColor: "var(--info)" }} />
          Explaining what these mean…
        </div>
      )}

      {explanations.status === "failed" && (
        <button
          type="button"
          onClick={generate}
          className="mt-3 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
        >
          Explaining failed &mdash; try again
        </button>
      )}

      {explanations.status === "none" && (
        <div className="mt-3">
          <p className="text-xs leading-relaxed text-muted">
            {explanations.reason === "ai_disabled"
              ? "AI insights are switched off for this repo."
              : explanations.reason === "plan"
                ? "A written explanation is a Pro feature — the signals above are free on every plan."
                : explanations.reason === "quota"
                  ? "You've used your explanations this month. The signals above are still here."
                  : "Have these signals explained in a sentence each."}
          </p>
          {explanations.canGenerate && (
            <button
              type="button"
              onClick={generate}
              className="mt-2 flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white"
              style={{ backgroundColor: "var(--accent)" }}
            >
              <Sparkle />
              Explain these
            </button>
          )}
        </div>
      )}

      <div className="mt-4 flex items-start justify-between gap-3 border-t border-border pt-2">
        <p className="text-[10px] leading-relaxed text-muted-faint">
          Computed from this change&rsquo;s files and this repository&rsquo;s history. These are things to look at, not
          predictions that something is broken.
        </p>
        {explanations.status === "ready" && (
          <div className="shrink-0 font-mono text-[10px] text-muted-faint">
            <InsightFeedback insightId={explanations.insightId} />
          </div>
        )}
      </div>
    </div>
  );
}
