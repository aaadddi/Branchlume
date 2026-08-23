"use client";

import { useEffect, useState } from "react";
import type { CommitWhyBody, WhyLink } from "@/lib/commit-why";
import { InsightFeedback } from "@/components/insight-feedback";

/**
 * Why this commit happened (AI-FEATURES.md feature 2).
 *
 * The chain renders first and always — it is retrieved, not generated, so it is
 * shown in the computed register with no sparkle and no hedging. The model's
 * sentence sits above it in the explained register, and the links it actually
 * relied on are marked, so "show the evidence" means the reader can see which
 * evidence rather than taking the citation on faith.
 */

type WhyResponse = {
  chain: WhyLink[];
  narrative:
    | { status: "ready"; body: CommitWhyBody; model: string; generatedAt: string; insightId: string }
    | { status: "pending" }
    | { status: "failed" }
    | { status: "none"; canGenerate: boolean; reason?: "plan" | "quota" | "ai_disabled" };
};

const POLL_MS = 3000;

const KIND_LABEL: Record<WhyLink["kind"], string> = {
  pr: "Pull request",
  commit: "Commit",
  review: "Review",
};

function Sparkle() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden className="shrink-0">
      <path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z" />
    </svg>
  );
}

export function CommitWhyTab({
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
  const [data, setData] = useState<WhyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  const url = `/api/repos/${repoId}/commits/${sha}/why`;
  const polling = data?.narrative.status === "pending";

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error("failed");
        const body = (await res.json()) as WhyResponse;
        if (!controller.signal.aborted) setData(body);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        if (!controller.signal.aborted) setError("Could not load the history for this commit.");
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
    setData((d) => (d ? { ...d, narrative: { status: "pending" } } : d));
    const res = await fetch(url, { method: "POST" });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? "Could not start generating.");
      setReloads((n) => n + 1);
    }
  };

  if (error) {
    return (
      <p className="rounded-lg px-3 py-2 text-xs" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
        {error}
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

  const { chain, narrative } = data;
  const used = narrative.status === "ready" ? new Set(narrative.body.usedLinks) : new Set<number>();

  return (
    <>
      {narrative.status === "ready" && (
        <div className="mb-4 border-l-2 pl-3" style={{ borderColor: "var(--accent)" }}>
          <div
            className="flex items-center gap-1.5 text-[9.5px] font-medium uppercase tracking-[0.13em]"
            style={{ color: "var(--muted-faint)" }}
          >
            <span style={{ color: "var(--accent)" }}>
              <Sparkle />
            </span>
            Why this happened
          </div>
          <p className="mt-1.5 text-xs leading-relaxed">{narrative.body.answer}</p>
        </div>
      )}

      {narrative.status === "pending" && (
        <div className="mb-4 flex items-center gap-2 text-sm text-muted">
          <span className="h-2 w-2 animate-pulse rounded-full" style={{ backgroundColor: "var(--info)" }} />
          Reading the history…
        </div>
      )}

      {narrative.status === "failed" && (
        <div className="mb-4">
          <p className="text-xs" style={{ color: "var(--danger)" }}>
            Generating the explanation failed.
          </p>
          <button
            type="button"
            onClick={generate}
            className="mt-2 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
          >
            Try again
          </button>
        </div>
      )}

      {narrative.status === "none" && (
        <div className="mb-4">
          <p className="text-xs leading-relaxed text-muted">
            {narrative.reason === "ai_disabled"
              ? "AI insights are switched off for this repo."
              : narrative.reason === "plan"
                ? "A written answer is a Pro feature — the evidence below is free on every plan."
                : narrative.reason === "quota"
                  ? "You've used every explanation in your plan this month. The evidence below is still here."
                  : chain.length < 2
                    ? "Not enough connected history to explain this change yet."
                    : "Have this evidence read back to you as an answer."}
          </p>
          {narrative.canGenerate && (
            <button
              type="button"
              onClick={generate}
              className="mt-2 rounded-lg px-3 py-1.5 text-xs font-medium text-white"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Explain why
            </button>
          )}
        </div>
      )}

      <h4 className="text-[9.5px] font-medium uppercase tracking-[0.13em] text-muted-faint">
        Evidence &middot; from this repository&rsquo;s history
      </h4>

      {chain.length === 0 ? (
        <p className="mt-2 text-xs leading-relaxed text-muted">
          No connected history recorded for this commit yet. It fills in as the repository syncs.
        </p>
      ) : (
        <ol className="mt-3">
          {chain.map((link, i) => {
            const isLast = i === chain.length - 1;
            const cited = used.has(i);
            return (
              <li key={`${link.kind}-${link.ref}-${i}`} className="relative pb-3 pl-6 last:pb-0">
                {/* A cited node is filled in the accent; an uncited one stays
                    hollow. The reader can see at a glance which evidence the
                    sentence above actually rests on. */}
                <span
                  className="absolute left-[3px] top-[5px] h-[9px] w-[9px] rounded-full"
                  style={{
                    backgroundColor: cited ? "var(--accent)" : "var(--surface)",
                    border: cited ? "none" : "1.5px solid var(--border-strong)",
                    boxShadow: "0 0 0 3px var(--surface)",
                  }}
                />
                {!isLast && (
                  <span
                    className="absolute bottom-0 left-[6.5px] top-[14px] w-[1.5px] rounded-full"
                    style={{ backgroundColor: "var(--border-strong)" }}
                  />
                )}
                <div className="flex items-baseline gap-2">
                  <span className="text-[9.5px] uppercase tracking-wide text-muted-faint">{KIND_LABEL[link.kind]}</span>
                  {link.kind === "commit" ? (
                    <a
                      href={`https://github.com/${owner}/${repoName}/commit/${link.ref}`}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="font-mono text-[10px] text-muted hover:text-accent-ink dark:hover:text-accent"
                    >
                      {link.ref.slice(0, 7)}
                    </a>
                  ) : (
                    <span className="font-mono text-[10px] text-muted">{link.ref}</span>
                  )}
                </div>
                <p className="mt-0.5 text-xs leading-snug text-foreground">{link.title}</p>
                {link.via.length > 0 && (
                  <p className="mt-0.5 truncate font-mono text-[10px] text-muted-faint" title={link.via.join(", ")}>
                    via {link.via.join(", ")}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {narrative.status === "ready" && (
        <div className="mt-4 flex items-start justify-between gap-3 border-t border-border pt-2 font-mono text-[10px] text-muted-faint">
          <span className="truncate pt-0.5">{narrative.model}</span>
          <InsightFeedback insightId={narrative.insightId} />
        </div>
      )}
    </>
  );
}
