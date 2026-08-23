"use client";

import { useRef, useState } from "react";
import type { TimelineBranchDTO } from "@/lib/timeline-branches";
import { TIMELINE_WINDOW_SIZE } from "@/lib/timeline-rows";
import { BranchCard } from "./branch-card";
import { CommitsPanel, type MainCommit } from "./commits-panel";
import { BranchStoryPanel } from "./branch-story-panel";
import { BranchComparePanel } from "./branch-compare-panel";
import { BranchRiskPanel } from "./branch-risk-panel";

type Filter = "all" | "open" | "merged";

/** How far the up/down controls move the window per click. */
const STEP = 2;
/** Fetch past the window so a step usually lands on rows already in hand. */
const FETCH_LIMIT = TIMELINE_WINDOW_SIZE + STEP * 2;
/** Typing settles before we ask the server. */
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Fixed row height, enforced on every row.
 *
 * The list is a scroll track: rows persist and the track is translated by a
 * whole number of rows. That arithmetic only works if every row is exactly
 * this tall, so the height is set rather than measured — a row that grew by a
 * pixel would otherwise drift the track out of alignment with the window.
 */
const ROW_H = 84;
const VIEWPORT_H = ROW_H * TIMELINE_WINDOW_SIZE;

/**
 * Row geometry, in px from the row's top. The dot and the connector that
 * leaves it are positioned from the same numbers so they can't drift apart:
 * the curve starts at the dot's right edge (not under it, which read as a
 * stray squiggle behind the node) and lands on the card's straight left edge
 * — clear of the 16px rounded corner it otherwise appeared to dead-end into.
 */
const NODE_TOP = 20;
const NODE_SIZE = 12;
const NODE_CENTER_Y = NODE_TOP + NODE_SIZE / 2;
/** Vertical middle of a card, which starts 6px down (py-1.5) and stands ~62px tall. */
const CARD_CENTER_Y = 37;

/** Two columns: the spine on the far left, the card beside it. */
const ROW_GRID = "grid grid-cols-[30px_minmax(0,1fr)] sm:grid-cols-[36px_minmax(0,1fr)]";

/**
 * The spine cell: the continuous main line, plus this row's node.
 *
 * Fill carries the state — solid for a branch that has landed, hollow for one
 * still open. That is the only thing the dot has to say, so it says it
 * without a colour key.
 */
function Spine({ open, muted = false }: { open?: boolean; muted?: boolean }) {
  return (
    <div className="relative flex justify-center">
      <span
        aria-hidden
        className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2"
        style={{ backgroundColor: "var(--border)" }}
      />
      <span
        aria-hidden
        className="absolute left-1/2 -translate-x-1/2 rounded-full"
        style={{
          width: NODE_SIZE,
          height: NODE_SIZE,
          top: NODE_TOP,
          ...(muted
            ? { backgroundColor: "var(--surface-sunken)", boxShadow: "0 0 0 3px var(--surface)" }
            : open
              ? { backgroundColor: "var(--surface)", border: "2px solid var(--info)", boxShadow: "0 0 0 3px var(--surface)" }
              : { backgroundColor: "var(--success)", boxShadow: "0 0 0 3px var(--surface)" }),
        }}
      />
    </div>
  );
}

/**
 * Spine node to card. Deliberately a bezier rather than a right-angled elbow
 * — it leaves the node horizontally and eases down into the card's edge, so
 * the join reads as a branch coming off the line rather than as a table rule.
 */
function Connector() {
  const w = NODE_SIZE;
  const h = CARD_CENTER_Y - NODE_CENTER_Y;
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute"
      style={{ left: -w, top: NODE_CENTER_Y, width: w, height: h }}
      viewBox={`0 0 ${w} ${h}`}
      fill="none"
      preserveAspectRatio="none"
    >
      <path
        d={`M0 0 C ${w * 0.55} 0, ${w * 0.45} ${h}, ${w} ${h}`}
        stroke="var(--border-strong)"
        strokeWidth="1.25"
        fill="none"
      />
    </svg>
  );
}

/** Stands in for a row whose data hasn't arrived, at exactly a row's height so the track can't shift. */
function SkeletonRow() {
  return (
    <li className={ROW_GRID} style={{ height: ROW_H }}>
      <Spine muted />
      <div className="relative py-1.5">
        <div className="h-[62px] animate-pulse rounded-2xl border border-border bg-surface-sunken/50" />
      </div>
    </li>
  );
}

function StepButton({
  direction,
  onClick,
  disabled,
}: {
  direction: "up" | "down";
  onClick: () => void;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={direction === "up" ? "Show newer branches" : "Show older branches"}
      className="flex h-7 w-7 items-center justify-center rounded-lg border border-border text-muted transition-colors disabled:opacity-35 enabled:hover:border-accent enabled:hover:text-accent-ink dark:enabled:hover:text-accent"
    >
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
        <path d={direction === "up" ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const lastActivityOf = (b: TimelineBranchDTO) => b.mergedAt ?? b.createdAt;

export function TimelineList({
  repoId,
  owner,
  repoName,
  defaultBranchLabel,
  initialBranches,
  initialTotal,
  initialAvatars,
  historyComplete,
  mainCommits,
  mainCommitsTotal,
}: {
  repoId: string;
  owner: string;
  repoName: string;
  defaultBranchLabel: string;
  /** The first window, server-rendered. Later windows arrive from the API. */
  initialBranches: TimelineBranchDTO[];
  initialTotal: number;
  initialAvatars: Record<string, string | null>;
  historyComplete: boolean;
  /** First page of default-branch commits for the side panel, server-rendered. */
  mainCommits: MainCommit[];
  mainCommitsTotal: number;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [windowStart, setWindowStart] = useState(0);
  /** Which branch the commits panel is showing; null = the default branch. */
  const [selectedBranch, setSelectedBranch] = useState<string | null>(null);
  /**
   * Which view the right column shows for a selected branch. Only meaningful
   * while one is selected — the default branch has commits but no story, since
   * a story is about a bounded piece of work rather than a repo's mainline.
   */
  const [panel, setPanel] = useState<"commits" | "story" | "vs main" | "risk">("commits");

  /**
   * Rows by absolute position, filling in as they're fetched — the track the
   * viewport scrolls over. Sparse on purpose: a gap renders as a skeleton at
   * exactly a row's height, so the track's geometry never depends on what has
   * loaded.
   */
  const [loaded, setLoaded] = useState<(TimelineBranchDTO | undefined)[]>(initialBranches);
  const [total, setTotal] = useState(initialTotal);
  const [avatars, setAvatars] = useState<Record<string, string | null>>(initialAvatars);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Guards against a slower earlier request landing after a newer one and
  // painting stale rows — every fetch stamps a sequence number and only the
  // newest is allowed to write state.
  const requestSeq = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Fetches the rows for a position and merges them in.
   *
   * `reset` is for a new result set (a different search or filter), where
   * positions no longer refer to the same branches and anything already
   * loaded has to be thrown away rather than merged into.
   */
  const load = async (offset: number, q: string, f: Filter, reset: boolean) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ offset: String(offset), limit: String(FETCH_LIMIT), filter: f });
      if (q.trim()) params.set("q", q.trim());
      const res = await fetch(`/api/repos/${repoId}/branches?${params}`);
      if (!res.ok) throw new Error(`request failed (${res.status})`);
      const data = await res.json();
      if (seq !== requestSeq.current) return;
      setTotal(data.total);
      setAvatars((prev) => ({ ...prev, ...data.avatars }));
      setLoaded((prev) => {
        const next = reset ? [] : [...prev];
        (data.branches as TimelineBranchDTO[]).forEach((b, i) => {
          next[offset + i] = b;
        });
        return next;
      });
    } catch (e) {
      if (seq !== requestSeq.current) return;
      setError(e instanceof Error ? e.message : "failed to load branches");
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  // Distinguishes "this repo genuinely has no branches" from "your search/
  // filter matched none of the ones it has" — the empty state below reads
  // very differently depending on which is true.
  const filtering = query.trim().length > 0 || filter !== "all";
  const maxStart = Math.max(0, total - TIMELINE_WINDOW_SIZE);
  const start = Math.min(windowStart, maxStart);

  // The selected branch's palette slot, so the story panel's spine matches the
  // card that opened it. Falls back to 0 when the branch is outside the loaded
  // window — the row exists, its color just hasn't been fetched yet.
  const selectedColorIndex =
    loaded.find((b) => b?.name === selectedBranch)?.colorIndex ?? 0;
  const windowRows = Array.from({ length: TIMELINE_WINDOW_SIZE }, (_, i) => loaded[start + i]);

  const step = (direction: "up" | "down") => {
    const next =
      direction === "up" ? Math.max(0, start - STEP) : Math.min(maxStart, start + STEP);
    setWindowStart(next);
    // Only reach for the network when the new window isn't already in hand —
    // the fetch overshoots the window by design, so most steps are free.
    const needed = Array.from({ length: TIMELINE_WINDOW_SIZE }, (_, i) => next + i);
    if (needed.some((i) => i < total && loaded[i] === undefined)) {
      load(next, query, filter, false);
    }
  };

  /** A new result set: positions are meaningless against the old one, so start over. */
  const restart = (q: string, f: Filter, debounced: boolean) => {
    setWindowStart(0);
    if (debounce.current) clearTimeout(debounce.current);
    const run = () => load(0, q, f, true);
    // A click is deliberate and runs at once; typing waits for a pause.
    if (debounced) debounce.current = setTimeout(run, SEARCH_DEBOUNCE_MS);
    else run();
  };

  // Selecting a branch retargets the commits panel beside the timeline.
  const selectBranch = (name: string) => setSelectedBranch((current) => (current === name ? null : name));

  const lastLoadedInWindow = [...windowRows].reverse().find((b) => b !== undefined);

  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-10 sm:px-6 md:px-8 2xl:max-w-[1700px]">
      {!historyComplete && (
        <p className="mb-4 flex items-center gap-2 rounded-xl border border-dashed border-border bg-surface px-4 py-2.5 text-xs text-muted">
          <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full" style={{ backgroundColor: "var(--info)" }} />
          Still importing this repo&rsquo;s full branch history — older branches may not be listed yet.
        </p>
      )}

      {/* Timeline left, commits right. The timeline column is capped rather
          than taking half the page: a card is a branch name and one line of
          stats, so past ~520px it is mostly empty space, and the commits list
          uses the room better.

          Two explicit grid rows rather than a hand-tuned top offset on the
          commits panel: the chip occupies row 1 of BOTH columns, so row 2
          starts at the same y on each side and the panel lines up with the
          first branch card no matter how tall the chip renders. */}
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          {/* The spine is the default branch, which nothing otherwise says.
              The chip caps the line so the line reads as that branch. Filter
              and search used to be their own full-width row above this one;
              folded in here, smaller, so the timeline doesn't open with a
              toolbar before it opens with any actual branches. */}
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium"
              style={{ borderColor: "var(--accent)", color: "var(--accent-ink)", backgroundColor: "var(--accent-soft)" }}
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                <circle cx="4" cy="3" r="1.6" />
                <circle cx="4" cy="13" r="1.6" />
                <circle cx="12" cy="6" r="1.6" />
                <path d="M4 4.6v6.8M5.6 3H9a3 3 0 0 1 3 3v0" strokeLinecap="round" />
              </svg>
              {defaultBranchLabel}
            </span>

            <div className="flex items-center gap-1.5">
              <select
                value={filter}
                onChange={(e) => {
                  const f = e.target.value as Filter;
                  setFilter(f);
                  restart(query, f, false);
                }}
                aria-label="Filter branches"
                className="rounded-md border border-border bg-surface px-1.5 py-1 text-xs text-foreground"
              >
                <option value="all">All branches</option>
                <option value="open">Open only</option>
                <option value="merged">Merged only</option>
              </select>
              <input
                value={query}
                onChange={(e) => {
                  const q = e.target.value;
                  setQuery(q);
                  restart(q, filter, true);
                }}
                placeholder="Search…"
                aria-label="Search branches"
                className="w-24 rounded-md border border-border bg-surface px-1.5 py-1 text-xs text-foreground placeholder:text-muted sm:w-32"
              />
            </div>
          </div>
        </div>

        {/* Reserves row 1 in the right column so row 2 aligns. Hidden while
            the layout is stacked, where there are no columns to align. */}
        <div aria-hidden className="hidden lg:block lg:col-start-2 lg:row-start-1" />

        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          {/* The fixed-height scroll viewport below only makes sense when
              there's something to scroll through — a repo where every commit
              landed straight on main (no PRs, ever) has zero branches, not a
              slow-to-load list of them, and reserving 420px of empty scroll
              track for that case is exactly what read as a broken blank
              panel next to the commits list. Skip the viewport entirely and
              show a real explanation instead. */}
          {total > 0 ? (
            <div className="overflow-hidden" style={{ height: VIEWPORT_H }}>
              <ul
                className="min-w-0"
                style={{
                  transform: `translateY(-${start * ROW_H}px)`,
                  transition: "transform 420ms cubic-bezier(0.33, 1, 0.68, 1)",
                }}
              >
                {Array.from({ length: Math.max(start + TIMELINE_WINDOW_SIZE, loaded.length) }, (_, i) => {
                  if (i >= total) return null;
                  const b = loaded[i];
                  if (!b) return <SkeletonRow key={`skeleton-${i}`} />;
                  return (
                    <li key={b.name} className={ROW_GRID} style={{ height: ROW_H }}>
                      <Spine open={b.mergedAt === null} />
                      <div className="relative py-1.5">
                        <Connector />
                        <BranchCard
                          branch={{ ...b, createdAt: new Date(b.createdAt), mergedAt: b.mergedAt ? new Date(b.mergedAt) : null }}
                          at={new Date(lastActivityOf(b))}
                          owner={owner}
                          repoName={repoName}
                          avatarByLogin={avatars}
                          onSelect={selectBranch}
                          selected={selectedBranch === b.name}
                          dimmed={selectedBranch !== null && selectedBranch !== b.name}
                          compact
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            !loading && (
              <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">
                {filtering ? (
                  <>No branches match{query.trim() ? ` “${query.trim()}”` : " this filter"}.</>
                ) : (
                  <>Every commit here landed straight on {defaultBranchLabel} — no branches to show.</>
                )}
              </div>
            )
          )}

          {error && (
            <p className="py-3 text-center text-xs" style={{ color: "var(--danger)" }}>
              Couldn&rsquo;t load branches &mdash; {error}
            </p>
          )}

          {/* --- Window controls */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[11px] text-muted">
            <span className="tabular-nums">
              {total === 0
                ? "No branches"
                : `${start + 1}–${Math.min(start + TIMELINE_WINDOW_SIZE, total)} of ${total} ${
                    total === 1 ? "branch" : "branches"
                  }`}
              {lastLoadedInWindow && ` · to ${fmtDate(lastActivityOf(lastLoadedInWindow))}`}
            </span>
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-3 w-3 rounded-full"
                  style={{ backgroundColor: "var(--surface)", border: "2px solid var(--info)" }}
                />
                Open
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-full" style={{ backgroundColor: "var(--success)" }} />
                Merged
              </span>
              <div className="flex gap-1">
                <StepButton direction="up" disabled={start === 0} onClick={() => step("up")} />
                <StepButton direction="down" disabled={start >= maxStart} onClick={() => step("down")} />
              </div>
            </div>
          </div>
        </div>

        {/* pt-1.5 mirrors the card cell's own top padding inside a row, which
            is what still separated the panel's top edge from the first card's
            after the grid rows were matched up. */}
        <div className="mt-8 min-w-0 lg:col-start-2 lg:row-start-2 lg:mt-0 lg:pt-1.5">
          {/* The switch appears only with a branch selected: it would offer a
              story for the default branch otherwise, which has none to tell. */}
          {selectedBranch && (
            <div className="mb-2 flex gap-1" role="tablist">
              {(["commits", "story", "vs main", "risk"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={panel === tab}
                  onClick={() => setPanel(tab)}
                  className="rounded-lg px-2.5 py-1 text-xs font-medium capitalize transition-colors"
                  style={
                    panel === tab
                      ? { backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }
                      : { color: "var(--muted)" }
                  }
                >
                  {tab}
                </button>
              ))}
            </div>
          )}

          {selectedBranch && panel === "story" ? (
            <BranchStoryPanel
              key={selectedBranch}
              repoId={repoId}
              owner={owner}
              repoName={repoName}
              branch={selectedBranch}
              colorIndex={selectedColorIndex}
            />
          ) : selectedBranch && panel === "risk" ? (
            <BranchRiskPanel key={selectedBranch} repoId={repoId} branch={selectedBranch} />
          ) : selectedBranch && panel === "vs main" ? (
            <BranchComparePanel
              key={selectedBranch}
              repoId={repoId}
              owner={owner}
              repoName={repoName}
              branch={selectedBranch}
            />
          ) : (
            <CommitsPanel
              key={selectedBranch ?? "__default__"}
              repoId={repoId}
              owner={owner}
              repoName={repoName}
              defaultBranchLabel={defaultBranchLabel}
              mainCommits={mainCommits}
              mainCommitsTotal={mainCommitsTotal}
              selectedBranch={selectedBranch}
              onClearBranch={() => {
                setSelectedBranch(null);
                // Reset, or the next branch selected would open on whichever
                // tab the previous one happened to be left on.
                setPanel("commits");
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
