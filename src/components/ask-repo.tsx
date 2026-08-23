"use client";

import { useEffect, useRef, useState } from "react";
import type { AskResult } from "@/lib/ask";
import { InsightFeedback } from "@/components/insight-feedback";

/**
 * Ask this repo (AI-FEATURES.md features 4 + 13).
 *
 * A persistent input in the repo header rather than a tab — the repo header
 * deliberately has no tab bar any more, and a question is something you ask
 * from wherever you are, not a place you navigate to.
 *
 * The evidence renders below the answer in the computed register: it was
 * retrieved by SQL, not generated, and the items the answer actually leaned on
 * are marked. Someone who distrusts the sentence can check it without leaving
 * the panel, which is the entire point of the feature.
 */

const EXAMPLES = [
  "Why do we use Redis here?",
  "When did we introduce the sync worker?",
  "What changed around authentication?",
];

const KIND_LABEL: Record<AskResult["evidence"][number]["kind"], string> = {
  commit: "Commit",
  pr: "Pull request",
  review: "Review",
  file: "File",
};

function Sparkle() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden className="shrink-0">
      <path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z" />
    </svg>
  );
}

export function AskRepo({ repoId, owner, repoName }: { repoId: string; owner: string; repoName: string }) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<AskResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Focus on open, and close on Escape or an outside click — the same
  // conventions the user menu already uses, so this behaves like the rest of
  // the app rather than inventing its own.
  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  const ask = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || asking) return;
    setAsking(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch(`/api/repos/${repoId}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: trimmed }),
      });
      const body = await res.json();
      if (!res.ok) setError(body.error ?? "Could not answer that.");
      else setResult(body as AskResult);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setAsking(false);
    }
  };

  const used = new Set(result?.usedEvidence ?? []);

  return (
    <div ref={panelRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-xs text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
      >
        <span style={{ color: "var(--accent)" }}>
          <Sparkle />
        </span>
        Ask this repo
      </button>

      {open && (
        <div className="absolute right-0 z-30 mt-2 w-[min(30rem,calc(100vw-2rem))] rounded-2xl border border-border bg-surface p-4 shadow-card">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void ask(question);
            }}
          >
            <input
              ref={inputRef}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={300}
              placeholder="Why do we use Redis here?"
              disabled={asking}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm disabled:opacity-60"
            />
          </form>

          {!result && !asking && !error && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => {
                    setQuestion(ex);
                    void ask(ex);
                  }}
                  className="rounded-full border border-border px-2 py-1 text-[11px] text-muted-faint hover:border-accent hover:text-accent-ink dark:hover:text-accent"
                >
                  {ex}
                </button>
              ))}
            </div>
          )}

          {asking && (
            <div className="mt-3 flex items-center gap-2 text-sm text-muted">
              <span className="h-2 w-2 animate-pulse rounded-full" style={{ backgroundColor: "var(--info)" }} />
              Searching this repo&rsquo;s history…
            </div>
          )}

          {error && (
            <p
              className="mt-3 rounded-lg px-3 py-2 text-xs"
              style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
            >
              {error}
            </p>
          )}

          {result && (
            <div className="mt-3 max-h-[22rem] overflow-y-auto">
              <div className="border-l-2 pl-3" style={{ borderColor: "var(--accent)" }}>
                <div
                  className="flex items-center gap-1.5 text-[9.5px] font-medium uppercase tracking-[0.13em]"
                  style={{ color: "var(--muted-faint)" }}
                >
                  <span style={{ color: "var(--accent)" }}>
                    <Sparkle />
                  </span>
                  Answer
                </div>
                <p className="mt-1.5 text-xs leading-relaxed">{result.answer}</p>
              </div>

              {result.evidence.length > 0 && (
                <>
                  <h4 className="mt-4 text-[9.5px] font-medium uppercase tracking-[0.13em] text-muted-faint">
                    Evidence &middot; {result.retrieval.commits} commits, {result.retrieval.prs} PRs,{" "}
                    {result.retrieval.files} files searched
                  </h4>
                  <ul className="mt-2 space-y-1.5">
                    {result.evidence.map((e, i) => (
                      <li
                        key={`${e.kind}-${e.ref}-${i}`}
                        className="border-l-2 pl-2.5"
                        // Cited evidence is marked. Without this the list is
                        // just "things that matched a keyword" and the reader
                        // has no way to tell which of them the sentence rests on.
                        style={{ borderColor: used.has(i) ? "var(--accent)" : "transparent" }}
                      >
                        <div className="flex items-baseline gap-2">
                          <span className="text-[9.5px] uppercase tracking-wide text-muted-faint">
                            {KIND_LABEL[e.kind]}
                          </span>
                          {e.kind === "commit" ? (
                            <a
                              href={`https://github.com/${owner}/${repoName}/commit/${e.ref}`}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="font-mono text-[10px] text-muted hover:text-accent-ink dark:hover:text-accent"
                            >
                              {e.ref.slice(0, 7)}
                            </a>
                          ) : e.kind === "pr" ? (
                            <a
                              href={`https://github.com/${owner}/${repoName}/pull/${e.ref.replace("#", "")}`}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="font-mono text-[10px] text-muted hover:text-accent-ink dark:hover:text-accent"
                            >
                              {e.ref}
                            </a>
                          ) : (
                            <span className="truncate font-mono text-[10px] text-muted">{e.ref}</span>
                          )}
                        </div>
                        <p className="truncate text-[11px] text-foreground" title={e.title}>
                          {e.title}
                        </p>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              <div className="mt-3 flex items-start justify-between gap-3 border-t border-border pt-2">
                <p className="text-[10px] leading-relaxed text-muted-faint">
                  Answered from commit messages, pull requests and reviews — not from reading the code as it stands
                  today.
                </p>
                {/* Only when a model actually answered. A retrieval-only reply
                    ("nothing mentions redis") has no generated output to judge. */}
                {result.insightId && (
                  <div className="shrink-0 font-mono text-[10px] text-muted-faint">
                    <InsightFeedback insightId={result.insightId} />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
