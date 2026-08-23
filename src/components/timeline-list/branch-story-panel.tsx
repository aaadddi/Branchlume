"use client";

import { useEffect, useState } from "react";
import type { BranchStoryBody } from "@/lib/branch-story";
import { branchColor } from "./branch-card";
import { InsightFeedback } from "@/components/insight-feedback";

/**
 * The story for one branch (AI-FEATURES.md feature 1).
 *
 * Two visual registers, deliberately distinguishable before a word is read:
 * model-written prose carries a solid accent hairline and always cites the
 * commits it came from, while the "worth reviewing" note carries a dashed amber
 * one. A prediction that turns out wrong must not look identical to a summary
 * that was right, or it drags the summary's credibility down with it.
 *
 * Never blocks on generation. The panel renders a state — none / pending /
 * ready / failed — and polls; the model call happens in the worker.
 */

type StoryResponse =
  | { status: "ready"; story: BranchStoryBody; model: string; generatedAt: string; insightId: string }
  | { status: "pending" }
  | { status: "failed" }
  | { status: "none"; canGenerate: boolean; reason?: "plan" | "quota" | "ai_disabled" };

/** Slow enough not to hammer the queue, fast enough that a ~15s generation doesn't feel abandoned. */
const POLL_MS = 3000;

function Sparkle() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden className="shrink-0">
      <path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z" />
    </svg>
  );
}

function Kicker({ children, tone = "accent" }: { children: React.ReactNode; tone?: "accent" | "warning" }) {
  return (
    <div
      className="flex items-center gap-1.5 text-[9.5px] font-medium uppercase tracking-[0.13em]"
      style={{ color: tone === "warning" ? "var(--warning)" : "var(--muted-faint)" }}
    >
      {tone === "accent" && (
        <span style={{ color: "var(--accent)" }}>
          <Sparkle />
        </span>
      )}
      {children}
    </div>
  );
}

/** The citation chips. Short shas, linked out to GitHub — an uncheckable claim is the thing this product exists to remove. */
function ShaChips({ shas, owner, repoName }: { shas: string[]; owner: string; repoName: string }) {
  if (shas.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {shas.map((sha) => (
        <a
          key={sha}
          href={`https://github.com/${owner}/${repoName}/commit/${sha}`}
          target="_blank"
          rel="noreferrer noopener"
          className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
        >
          {sha.slice(0, 7)}
        </a>
      ))}
    </div>
  );
}

export function BranchStoryPanel({
  repoId,
  owner,
  repoName,
  branch,
  colorIndex,
}: {
  repoId: string;
  owner: string;
  repoName: string;
  branch: string;
  colorIndex: number;
}) {
  const [state, setState] = useState<StoryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  /**
   * Bumped to force a re-fetch after the user asks for a generation, rather
   * than calling the fetcher directly from the click handler — that keeps
   * exactly one place (the effect below) allowed to write `state`, so a poll
   * landing late can never overwrite a newer status.
   */
  const [reloads, setReloads] = useState(0);

  const url = `/api/repos/${repoId}/branch-story?branch=${encodeURIComponent(branch)}`;
  const polling = state?.status === "pending";

  // One subscription to the endpoint: fetch on mount, then keep polling only
  // while a job is actually in flight. An idle panel makes no requests, and
  // the abort on cleanup means a response arriving after the user picked a
  // different branch can't paint the wrong branch's story.
  useEffect(() => {
    const controller = new AbortController();

    const load = async () => {
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error("could not load the story");
        const data = (await res.json()) as StoryResponse;
        if (!controller.signal.aborted) setState(data);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        if (!controller.signal.aborted) setError("Could not load the story.");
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
    // Optimistically pending, which also starts the poll — the worker picks
    // the job up long before the next tick lands.
    setState({ status: "pending" });
    const res = await fetch(url, { method: "POST" });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? "Could not start generating.");
      setReloads((n) => n + 1);
    }
  };

  const accent = branchColor(colorIndex);

  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <div className="mb-3 flex items-center gap-2">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: accent }} />
        <span className="truncate font-mono text-xs text-muted">{branch}</span>
      </div>

      {error && (
        <p className="rounded-lg px-3 py-2 text-xs" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
          {error}
        </p>
      )}

      {state === null && <SkeletonStory />}

      {state?.status === "pending" && (
        <div className="flex items-center gap-2 py-6 text-sm text-muted">
          <span className="h-2 w-2 animate-pulse rounded-full" style={{ backgroundColor: "var(--info)" }} />
          Reading the branch… this takes about fifteen seconds.
        </div>
      )}

      {state?.status === "failed" && (
        <div className="py-4">
          <p className="text-sm" style={{ color: "var(--danger)" }}>
            Generating this story failed.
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
        <div className="py-4">
          <p className="text-sm text-muted">
            {state.reason === "ai_disabled"
              ? "AI insights are switched off for this repo."
              : state.reason === "plan"
                ? "Branch stories aren't included on your plan."
                : state.reason === "quota"
                  ? "You've used every branch story in your plan this month."
                  : "See what this branch turned out to be — its arc, and whether it drifted from what the PR said it would do."}
          </p>
          {state.canGenerate && (
            <button
              type="button"
              onClick={generate}
              className="mt-3 rounded-lg px-3 py-1.5 text-xs font-medium text-white"
              style={{ backgroundColor: "var(--accent)" }}
            >
              Generate story
            </button>
          )}
        </div>
      )}

      {state?.status === "ready" && (
        <>
          {/* Explained: model prose over evidence you can open. */}
          <div className="border-l-2 pl-3" style={{ borderColor: "var(--accent)" }}>
            <Kicker>Branch story</Kicker>
            <h3 className="mt-1.5 text-[13.5px] font-semibold leading-snug">{state.story.headline}</h3>
            {state.story.summary && <p className="mt-1 text-xs leading-relaxed text-muted">{state.story.summary}</p>}
          </div>

          <ol className="mt-4">
            {state.story.stages.map((stage, i) => {
              const isLast = i === state.story.stages.length - 1;
              const open = expanded === i;
              return (
                <li key={`${stage.label}-${i}`} className="relative pl-6 pb-3 last:pb-0">
                  <span
                    className="absolute left-[3px] top-[5px] h-[9px] w-[9px] rounded-full"
                    style={{ backgroundColor: accent, boxShadow: "0 0 0 3px var(--surface)" }}
                  />
                  {/* Tinted with the branch's own color rather than a neutral
                      border token: at 1px on a dark surface --border-strong is
                      effectively invisible, which left the stages reading as
                      loose bullets instead of one spine. */}
                  {!isLast && (
                    <span
                      className="absolute left-[6.5px] top-[14px] bottom-0 w-[1.5px] rounded-full"
                      style={{ backgroundColor: `color-mix(in srgb, ${accent} 45%, transparent)` }}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : i)}
                    aria-expanded={open}
                    className="w-full text-left text-xs font-medium hover:text-accent-ink dark:hover:text-accent"
                  >
                    {stage.label}
                  </button>
                  {open && (
                    <div className="mt-1">
                      <p className="text-xs leading-relaxed text-muted">{stage.detail}</p>
                      <ShaChips shas={stage.commitShas} owner={owner} repoName={repoName} />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>

          {/* Inferred: a judgement, not a fact. Dashed and hedged so it never
              reads with the same authority as the cited prose above. */}
          {state.story.mixedConcerns && (
            <div
              className="mt-3 border-l-2 border-dashed pl-3"
              style={{ borderColor: "var(--warning)" }}
            >
              <Kicker tone="warning">Worth reviewing</Kicker>
              <p className="mt-1 text-xs leading-relaxed text-muted">{state.story.mixedConcerns}</p>
            </div>
          )}

          <div className="mt-4 flex items-start justify-between gap-3 border-t border-border pt-2 font-mono text-[10px] text-muted-faint">
            <span className="truncate pt-0.5">{state.model}</span>
            <InsightFeedback insightId={state.insightId} />
          </div>
        </>
      )}
    </div>
  );
}

/** Matches the ready layout's rhythm so the panel doesn't jump when the story lands. */
function SkeletonStory() {
  return (
    <div className="animate-pulse space-y-2 py-1">
      <div className="h-3 w-2/3 rounded bg-surface-sunken" />
      <div className="h-3 w-full rounded bg-surface-sunken" />
      <div className="h-3 w-4/5 rounded bg-surface-sunken" />
    </div>
  );
}
