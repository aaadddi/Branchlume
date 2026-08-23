"use client";

import { useEffect, useMemo, useState } from "react";
import { COMMITS_PAGE_SIZE } from "@/lib/timeline-rows";
import type { ChipTotal } from "@/lib/change-chips";
import { CommitDrawer } from "./commit-drawer";

/** One commit's chips + total lines changed — see /api/repos/[id]/commits/chips. */
type CommitMeta = { chips: ChipTotal[]; additions: number; deletions: number };

/** Default-branch commits, server-rendered from the Event table — no fetch on mount. */
export type MainCommit = {
  sha: string | null;
  messageSummary: string | null;
  authorLogin: string | null;
  authorName: string | null;
  authorAvatarUrl: string | null;
  timestamp: string;
};

/** Feature-branch commits, lazily fetched — see /api/repos/[id]/branch-commits. */
type BranchCommit = {
  sha: string;
  message: string;
  author_login: string | null;
  author_name: string | null;
  author_avatar: string | null;
  timestamp: string | null;
};

type Row = {
  sha: string | null;
  message: string;
  author: string | null;
  avatar: string | null;
  timestamp: string | null;
};


/**
 * A commit row's minimum height — a floor, not a fixed size. Chips are shown
 * in full with no cutoff, so a commit touching many categories legitimately
 * needs more room than one touching a single file; forcing every row to the
 * same height either clipped chips or overlapped the next row (both tried,
 * both wrong). This is what the typical one-line case reserves up front so
 * paging doesn't visibly resize the panel for the common row, while an
 * unusually wide one is still free to grow.
 */
const ROW_H = 50;

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";

/** Placeholder at exactly a row's height, so a page in flight can't change the panel's size. */
function SkeletonRow() {
  return (
    <li className="flex items-start gap-2.5 py-2" style={{ minHeight: ROW_H }}>
      <span className="mt-0.5 h-5 w-5 shrink-0 animate-pulse rounded-full bg-surface-sunken" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="h-2.5 w-3/4 animate-pulse rounded bg-surface-sunken" />
        <div className="h-2 w-2/5 animate-pulse rounded bg-surface-sunken" />
      </div>
    </li>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "")).toUpperCase();
}

/** Only the headline — a commit body would blow up the row height in a list this narrow. */
const headline = (message: string) => message.split("\n")[0];

export function CommitsPanel({
  repoId,
  owner,
  repoName,
  defaultBranchLabel,
  mainCommits,
  mainCommitsTotal,
  selectedBranch,
  onClearBranch,
}: {
  repoId: string;
  owner: string;
  repoName: string;
  defaultBranchLabel: string;
  /** First page only — later pages come from /api/repos/[id]/commits. */
  mainCommits: MainCommit[];
  mainCommitsTotal: number;
  /** null = show the default branch's commits, which came down with the page. */
  selectedBranch: string | null;
  onClearBranch: () => void;
}) {
  /** Fetched pages past the first; null means "showing the server-rendered page 1". */
  const [mainRows, setMainRows] = useState<MainCommit[] | null>(null);
  const [branchRows, setBranchRows] = useState<BranchCommit[] | null>(null);
  // Initial value rather than a setState inside the effect: the parent gives
  // this component a `key` per selection, so every branch change mounts a
  // fresh instance and the "reset everything for the new branch" work that
  // would otherwise live in an effect is just initial state.
  const [loading, setLoading] = useState(selectedBranch !== null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  /** The commit whose drawer is open, or null. Holds the row's own data so the drawer's header renders instantly. */
  const [openCommit, setOpenCommit] = useState<{
    sha: string;
    message: string;
    author: string | null;
    timestamp: string | null;
  } | null>(null);

  // Feature-branch commits were never part of the bulk sync (only the default
  // branch's history is), so they're fetched on selection. The route caches
  // them in Redis indefinitely — merged history can't change.
  useEffect(() => {
    if (!selectedBranch) return;
    let cancelled = false;
    fetch(`/api/repos/${repoId}/branch-commits?branch=${encodeURIComponent(selectedBranch)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`request failed (${res.status})`);
        return res.json();
      })
      .then((data) => {
        if (!cancelled) setBranchRows(data.commits ?? []);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "failed to load");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [repoId, selectedBranch]);

  // Default-branch pages come from the server. A branch's commits don't: the
  // compare API returns that branch's whole list in one response, so once
  // it's fetched there is nothing further to page through and slicing it
  // locally is the honest thing to do.
  //
  // Driven from the paging control rather than an effect on `page`: the fetch
  // is a direct consequence of the click, and doing it here keeps the loading
  // flag out of an effect body (where it would be a state-sync).
  const goToPage = async (next: number) => {
    setPage(next);
    if (selectedBranch) return; // already have every row for a branch
    if (next === 1) {
      setMainRows(null); // page 1 is the server-rendered prop
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const offset = (next - 1) * COMMITS_PAGE_SIZE;
      const res = await fetch(`/api/repos/${repoId}/commits?offset=${offset}&limit=${COMMITS_PAGE_SIZE}`);
      if (!res.ok) throw new Error(`request failed (${res.status})`);
      const data = await res.json();
      setMainRows(data.commits ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "failed to load");
    } finally {
      setLoading(false);
    }
  };

  const rows: Row[] = useMemo(() => {
    if (selectedBranch) {
      return (branchRows ?? []).map((c) => ({
        sha: c.sha,
        message: headline(c.message),
        author: c.author_login ?? c.author_name,
        avatar: c.author_avatar,
        timestamp: c.timestamp,
      }));
    }
    return (mainRows ?? mainCommits).map((c) => ({
      sha: c.sha,
      message: headline(c.messageSummary ?? "(no message)"),
      author: c.authorLogin ?? c.authorName,
      avatar: c.authorAvatarUrl,
      timestamp: c.timestamp,
    }));
  }, [selectedBranch, branchRows, mainRows, mainCommits]);

  // For the default branch the server already returned exactly one page, so
  // the row list is the page; for a branch it's the whole list and gets
  // sliced. Total likewise comes from the server in the first case.
  const total = selectedBranch ? rows.length : mainCommitsTotal;
  const pageCount = Math.max(1, Math.ceil(total / COMMITS_PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageRows = selectedBranch
    ? rows.slice((safePage - 1) * COMMITS_PAGE_SIZE, safePage * COMMITS_PAGE_SIZE)
    : rows;

  // Change-chip badges + lines changed, fetched per page rather than eagerly
  // for the whole repo — see the batch route's own doc comment for why.
  // Keyed by sha so paging back to an already-seen page never re-fetches,
  // and a sha already resolved is skipped from the request even if it
  // reappears (e.g. the default branch's page 1 after a "Back to main"
  // from a branch view).
  const [metaBySha, setMetaBySha] = useState<Record<string, CommitMeta>>({});
  // A joined string, not `pageRows` itself, as the dependency: pageRows is a
  // fresh array on every render whenever a branch is selected (it's a
  // `.slice()`, not memoized), so using the array reference directly would
  // re-run this effect on every unrelated re-render — the internal "already
  // fetched" guard would no-op it, but only after re-diffing on every
  // keystroke elsewhere in the component. A string of the actual visible
  // shas only changes, by value, when what's on screen actually changes.
  const visibleShas = pageRows.map((r) => r.sha).filter((s): s is string => !!s).join(",");
  useEffect(() => {
    const shas = visibleShas.split(",").filter((s) => s && !(s in metaBySha));
    if (shas.length === 0) return;
    let cancelled = false;
    fetch(`/api/repos/${repoId}/commits/chips?shas=${shas.join(",")}`)
      .then((res) => (res.ok ? res.json() : { meta: {} }))
      .then((data) => {
        if (!cancelled) setMetaBySha((prev) => ({ ...prev, ...(data.meta ?? {}) }));
      })
      .catch(() => {
        // Chips/stats are a nice-to-have layered on top of a commit list
        // that's already fully usable without them — fail silently rather
        // than surfacing a second error state for a non-essential fetch.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- metaBySha is read, not a dependency: including it would refetch every time a fetch itself completes.
  }, [repoId, visibleShas]);

  return (
    <>
    <section className="flex flex-col rounded-2xl border border-border bg-surface p-4 shadow-card">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-sm font-semibold text-foreground">Commits</h2>
          <span className="truncate font-mono text-xs text-muted">
            {selectedBranch ?? defaultBranchLabel}
          </span>
        </div>
        {selectedBranch && (
          <button
            type="button"
            onClick={onClearBranch}
            className="rounded-lg border border-border px-2 py-0.5 text-[11px] font-medium text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
          >
            Back to {defaultBranchLabel}
          </button>
        )}
      </div>

      {loading && (
        <ul className="divide-y divide-border" style={{ minHeight: ROW_H * COMMITS_PAGE_SIZE }}>
          {Array.from({ length: COMMITS_PAGE_SIZE }, (_, i) => (
            <SkeletonRow key={i} />
          ))}
        </ul>
      )}

      {error && !loading && (
        <p className="rounded-xl border border-dashed px-3 py-4 text-xs" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>
          Couldn&rsquo;t load commits for this branch — {error}
        </p>
      )}

      {!loading && !error && rows.length === 0 && (
        <p className="py-6 text-center text-xs text-muted">No commits to show.</p>
      )}

      {!loading && !error && rows.length > 0 && (
        <>
          <ul className="divide-y divide-border" style={{ minHeight: ROW_H * COMMITS_PAGE_SIZE }}>
            {pageRows.map((c, i) => {
              const meta = c.sha ? metaBySha[c.sha] : undefined;
              return (
                <li
                  key={c.sha ?? `${safePage}:${i}`}
                  // -mx-2/px-2 so the hover surface extends past the text into
                  // the panel's own padding, which is what makes it read as a
                  // row rather than a highlighted paragraph.
                  className="group relative -mx-2 flex items-start gap-2.5 rounded-lg px-2 py-2 transition-colors hover:bg-surface-sunken has-[:focus-visible]:bg-surface-sunken"
                  style={{ minHeight: ROW_H }}
                >
                  {c.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.avatar} alt={c.author ?? ""} className="mt-0.5 h-5 w-5 shrink-0 rounded-full object-cover" />
                  ) : (
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-[8px] font-semibold text-muted">
                      {initials(c.author ?? "?")}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    {/* The stretched-link pattern: one button in the
                        accessibility tree, but its ::after covers the whole
                        row, so the click target is the row rather than a line
                        of text. Anything that must stay separately clickable
                        (the sha link) sits above it on z-10. */}
                    <button
                      type="button"
                      disabled={!c.sha}
                      onClick={() => {
                        const sha = c.sha;
                        if (sha) setOpenCommit({ sha, message: c.message, author: c.author, timestamp: c.timestamp });
                      }}
                      title={c.sha ? "Explain this commit" : c.message}
                      className="block w-full truncate text-left text-xs text-foreground after:absolute after:inset-0 after:content-[''] enabled:group-hover:text-accent-ink dark:enabled:group-hover:text-accent"
                    >
                      {c.message}
                    </button>
                    {/* Chips and lines-changed sit right after the sha on
                        this same line, not on a row of their own — every
                        chip is shown in full (no "+N" cutoff), so this line
                        wraps rather than truncating when a commit touches a
                        lot of ground. */}
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[10px] text-muted">
                      {c.author && <span className="truncate">{c.author}</span>}
                      <span>{fmtDate(c.timestamp)}</span>
                      {c.sha && (
                        <a
                          href={`https://github.com/${owner}/${repoName}/commit/${c.sha}`}
                          target="_blank"
                          rel="noreferrer"
                          className="relative z-10 font-mono hover:text-accent-ink dark:hover:text-accent"
                        >
                          {c.sha.slice(0, 7)}
                        </a>
                      )}
                      {meta && (
                        <span className="tabular-nums">
                          <span style={{ color: "var(--success)" }}>+{meta.additions}</span>{" "}
                          <span style={{ color: "var(--danger)" }}>&minus;{meta.deletions}</span>
                        </span>
                      )}
                      {meta?.chips.map((chip) => (
                        <span
                          key={chip.chip}
                          title={`${chip.label} · ${chip.changedLines} changed lines`}
                          className="rounded-md bg-surface-sunken px-1.5 py-0.5 text-[9px] font-medium text-muted"
                        >
                          {chip.label}
                        </span>
                      ))}
                    </p>
                  </div>

                  {/* Always present, not hover-only: a control the reader has
                      to discover by hovering is a control most readers never
                      find. Muted until the row is hovered. */}
                  {c.sha && (
                    <svg
                      viewBox="0 0 24 24"
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 self-center text-muted-faint transition-colors group-hover:text-accent"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      aria-hidden
                    >
                      <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </li>
              );
            })}
          </ul>

          {pageCount > 1 && (
            <div className="mt-3 flex items-center justify-between text-[11px] text-muted">
              <span className="tabular-nums">
                {(safePage - 1) * COMMITS_PAGE_SIZE + 1}&ndash;{Math.min(safePage * COMMITS_PAGE_SIZE, total)} of {total}
              </span>
              {/* Icon-only, matching the branch timeline's own up/down
                  step controls rather than a text "Prev/Next" pair. */}
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => goToPage(Math.max(1, safePage - 1))}
                  disabled={safePage === 1 || loading}
                  aria-label="Previous page"
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-border text-muted transition-colors disabled:opacity-35 enabled:hover:border-accent enabled:hover:text-accent-ink dark:enabled:hover:text-accent"
                >
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                    <path d="M10 4l-4 4 4 4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={() => goToPage(Math.min(pageCount, safePage + 1))}
                  disabled={safePage === pageCount || loading}
                  aria-label="Next page"
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-border text-muted transition-colors disabled:opacity-35 enabled:hover:border-accent enabled:hover:text-accent-ink dark:enabled:hover:text-accent"
                >
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                    <path d="M6 4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>

      {openCommit && (
        <CommitDrawer
          repoId={repoId}
          owner={owner}
          repoName={repoName}
          sha={openCommit.sha}
          message={openCommit.message}
          author={openCommit.author}
          timestamp={openCommit.timestamp}
          onClose={() => setOpenCommit(null)}
        />
      )}
    </>
  );
}
