"use client";

import { useEffect, useState } from "react";
import type { CommitExplainBody } from "@/lib/commit-explain";
import { CommitWhyTab } from "./commit-why-tab";
import { ConnectedFilesTab } from "./connected-files-tab";
import { InsightFeedback } from "@/components/insight-feedback";

/**
 * One commit, opened from a row in the commits panel (AI-FEATURES.md features
 * 7, 2, 3).
 *
 * Three tabs, each answering a different question about the same commit: what
 * it did, why it happened, and what else it touches. Each fetches only when
 * opened, so a reader who only wants one never pays for the other two.
 *
 * A drawer rather than a route: the commits panel is the reader's place in the
 * list, and a full page navigation loses it. Escape and the backdrop both
 * close, and focus is trapped nowhere on purpose — this is read-only.
 */

type ExplainResponse =
  | { status: "ready"; explanation: CommitExplainBody; model: string; generatedAt: string; insightId: string }
  | { status: "pending" }
  | { status: "failed" }
  | { status: "none"; canGenerate: boolean; reason?: "plan" | "quota" | "ai_disabled" };

const POLL_MS = 3000;

type TabId = "what" | "why" | "connected";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "what", label: "What changed" },
  { id: "why", label: "Why" },
  { id: "connected", label: "Connected files" },
];

const REACH_TONE: Record<CommitExplainBody["reach"], { label: string; color: string; soft: string }> = {
  high: { label: "High reach", color: "var(--danger)", soft: "var(--danger-soft)" },
  medium: { label: "Medium reach", color: "var(--warning)", soft: "var(--warning-soft)" },
  low: { label: "Low reach", color: "var(--success)", soft: "var(--success-soft)" },
};

function Sparkle() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden className="shrink-0">
      <path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z" />
    </svg>
  );
}

export function CommitDrawer({
  repoId,
  owner,
  repoName,
  sha,
  message,
  author,
  timestamp,
  onClose,
}: {
  repoId: string;
  owner: string;
  repoName: string;
  sha: string;
  message: string;
  author: string | null;
  /** Nullable to match the commits panel's own Row type — a synced commit can lack a timestamp. */
  timestamp: string | null;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<TabId>("what");
  const [state, setState] = useState<ExplainResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  const url = `/api/repos/${repoId}/commits/${sha}/explain`;
  const polling = state?.status === "pending";

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error("failed");
        const data = (await res.json()) as ExplainResponse;
        if (!controller.signal.aborted) setState(data);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        if (!controller.signal.aborted) setError("Could not load the explanation.");
      }
    };
    void load();
    const timer = polling ? setInterval(load, POLL_MS) : null;
    return () => {
      controller.abort();
      if (timer) clearInterval(timer);
    };
  }, [url, polling, reloads]);

  // Escape closes. Registered on the document rather than the panel so it works
  // regardless of where focus happens to be when the drawer opens.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const generate = async () => {
    setError(null);
    setState({ status: "pending" });
    const res = await fetch(url, { method: "POST" });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? "Could not start generating.");
      setReloads((n) => n + 1);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-black/40"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Commit ${sha.slice(0, 7)}`}
        className="relative flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-border bg-surface shadow-2xl"
      >
        <header className="sticky top-0 z-10 border-b border-border bg-surface px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium leading-snug">{message}</p>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                {author && <span>{author}</span>}
                {timestamp && <span>{new Date(timestamp).toLocaleDateString()}</span>}
                <a
                  href={`https://github.com/${owner}/${repoName}/commit/${sha}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="font-mono hover:text-accent-ink dark:hover:text-accent"
                >
                  {sha.slice(0, 7)}
                </a>
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="shrink-0 rounded-lg border border-border px-2 py-1 text-xs text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
            >
              &#10005;
            </button>
          </div>

          <div className="mt-3 flex gap-1" role="tablist">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className="rounded-lg px-2.5 py-1 text-xs font-medium transition-colors"
                style={
                  tab === t.id
                    ? { backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }
                    : { color: "var(--muted)" }
                }
              >
                {t.label}
              </button>
            ))}
          </div>
        </header>

        <div className="px-5 py-4">
          {tab === "why" && <CommitWhyTab repoId={repoId} owner={owner} repoName={repoName} sha={sha} />}
          {tab === "connected" && <ConnectedFilesTab repoId={repoId} owner={owner} repoName={repoName} sha={sha} />}

          {tab === "what" && (
          <>
          {error && (
            <p
              className="mb-3 rounded-lg px-3 py-2 text-xs"
              style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
            >
              {error}
            </p>
          )}

          {state === null && (
            <div className="animate-pulse space-y-2">
              <div className="h-3 w-2/3 rounded bg-surface-sunken" />
              <div className="h-3 w-full rounded bg-surface-sunken" />
              <div className="h-3 w-4/5 rounded bg-surface-sunken" />
            </div>
          )}

          {state?.status === "pending" && (
            <div className="flex items-center gap-2 py-4 text-sm text-muted">
              <span className="h-2 w-2 animate-pulse rounded-full" style={{ backgroundColor: "var(--info)" }} />
              Reading the diff…
            </div>
          )}

          {state?.status === "failed" && (
            <div>
              <p className="text-sm" style={{ color: "var(--danger)" }}>
                Explaining this commit failed.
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

          {state?.status === "none" && (
            <div>
              <p className="text-sm text-muted">
                {state.reason === "ai_disabled"
                  ? "AI insights are switched off for this repo."
                  : state.reason === "plan"
                    ? "Commit explanations aren't included on your plan."
                    : state.reason === "quota"
                      ? "You've used every commit explanation in your plan this month."
                      : "Find out what this commit does that its message doesn't say."}
              </p>
              {state.canGenerate && (
                <button
                  type="button"
                  onClick={generate}
                  className="mt-3 rounded-lg px-3 py-1.5 text-xs font-medium text-white"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  Explain this commit
                </button>
              )}
            </div>
          )}

          {state?.status === "ready" && (
            <>
              <div className="border-l-2 pl-3" style={{ borderColor: "var(--accent)" }}>
                <div
                  className="flex items-center gap-1.5 text-[9.5px] font-medium uppercase tracking-[0.13em]"
                  style={{ color: "var(--muted-faint)" }}
                >
                  <span style={{ color: "var(--accent)" }}>
                    <Sparkle />
                  </span>
                  What changed
                </div>
                <h3 className="mt-1.5 text-[13.5px] font-semibold leading-snug">{state.explanation.headline}</h3>
              </div>

              <ul className="mt-3 space-y-1.5">
                {state.explanation.why.map((line, i) => (
                  <li key={i} className="flex gap-2 text-xs leading-relaxed text-muted">
                    <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full" style={{ backgroundColor: "var(--muted-faint)" }} />
                    {line}
                  </li>
                ))}
              </ul>

              {/* Reach is the model's judgement, so it is hedged: a labelled
                  band with a stated reason you can check against the files,
                  never a bare score presented as measurement. */}
              <div
                className="mt-4 rounded-lg border border-dashed p-3"
                style={{ borderColor: REACH_TONE[state.explanation.reach].color }}
              >
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                  style={{
                    backgroundColor: REACH_TONE[state.explanation.reach].soft,
                    color: REACH_TONE[state.explanation.reach].color,
                  }}
                >
                  {REACH_TONE[state.explanation.reach].label}
                </span>
                <p className="mt-2 text-xs leading-relaxed text-muted">{state.explanation.reachReason}</p>
              </div>

              <div className="mt-4 flex items-start justify-between gap-3 border-t border-border pt-2 font-mono text-[10px] text-muted-faint">
                <span className="truncate pt-0.5">{state.model}</span>
                <InsightFeedback insightId={state.insightId} />
              </div>
            </>
          )}
          </>
          )}
        </div>
      </aside>
    </div>
  );
}
