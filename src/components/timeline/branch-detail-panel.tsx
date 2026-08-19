"use client";

import { useEffect, useMemo, useState } from "react";
import type { BranchSpineDTO } from "./timeline-client";
import { CheckBadge, ReviewBadge } from "@/components/pr-badges";

type BranchCommit = {
  sha: string;
  message: string;
  author_login: string | null;
  author_name: string | null;
  author_avatar: string | null;
  timestamp: string | null;
  parent_shas: string[];
};

type Contributor = {
  login: string | null;
  name: string | null;
  avatar: string | null;
  count: number;
};

type AheadBehind = { aheadBy: number; behindBy: number };

const PAGE_SIZE = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

const fmtDate = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" });

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "")).toUpperCase();
}

export function BranchDetailPanel({
  repoId,
  branch,
  onClose,
  onOpenCommit,
}: {
  repoId: string;
  branch: BranchSpineDTO;
  onClose: () => void;
  onOpenCommit: (sha: string) => void;
}) {
  const [commits, setCommits] = useState<BranchCommit[] | null>(null);
  const [contributors, setContributors] = useState<Contributor[] | null>(null);
  const [aheadBehind, setAheadBehind] = useState<AheadBehind | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedAuthor, setSelectedAuthor] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);

  // Parent mounts this with `key={branch.name}`, so a fresh instance (with
  // fresh initial state) is created per branch selection instead of this
  // effect needing to reset state itself — this effect only ever runs once
  // per mount.
  useEffect(() => {
    fetch(`/api/repos/${repoId}/branch-commits?branch=${encodeURIComponent(branch.name)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`request failed (${res.status})`);
        return res.json();
      })
      .then((data) => {
        setCommits(data.commits);
        setContributors(data.contributors);
        setAheadBehind(data.aheadBehind);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "failed to load"))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const authorKey = (c: BranchCommit) => c.author_login ?? c.author_name ?? "unknown";

  const filtered = useMemo(() => {
    if (!commits) return [];
    const q = query.trim().toLowerCase();
    return commits.filter((c) => {
      if (selectedAuthor && authorKey(c) !== selectedAuthor) return false;
      if (q && !c.message.toLowerCase().includes(q) && !c.sha.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [commits, selectedAuthor, query]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const createdAt = new Date(branch.createdAt);
  const mergedAt = branch.mergedAt ? new Date(branch.mergedAt) : null;
  const isMerged = mergedAt !== null;
  const lifespanDays = Math.max(
    0,
    Math.round(((mergedAt ?? new Date()).getTime() - createdAt.getTime()) / DAY_MS)
  );
  const contributorCount = contributors?.length ?? branch.uniqueAuthors;

  return (
    // No card chrome of its own — merged into TimelineClient's own card,
    // swapped in below the chart in place of CommitsPanel when a branch is
    // selected.
    <div className="overflow-hidden">
      <div className="px-6 pt-4">
        <button onClick={onClose} className="mb-3 text-xs text-muted hover:text-accent-ink dark:hover:text-accent">
          &larr; Back to timeline
        </button>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-6 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-lg font-semibold text-accent-ink dark:text-accent">{branch.name}</span>
            <span
              className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
              style={
                isMerged
                  ? { backgroundColor: "color-mix(in srgb, var(--success) 15%, transparent)", color: "var(--success)" }
                  : { backgroundColor: "color-mix(in srgb, var(--branch-gold) 15%, transparent)", color: "var(--branch-gold)" }
              }
            >
              {isMerged ? "Merged" : "Open"}
            </span>
            {branch.prNumber && (
              <span className="font-mono text-xs text-muted-faint">#{branch.prNumber}</span>
            )}
            <CheckBadge status={branch.checkStatus} />
            <ReviewBadge decision={branch.reviewDecision} />
          </div>
          <div className="mt-2 flex flex-col gap-1 text-xs text-muted">
            <div>
              diverged from{" "}
              <span className="font-mono text-foreground">{branch.baseRefName ?? "unknown"}</span>
            </div>
            <div>created {fmtDate(createdAt)}</div>
            {branch.additions !== null && branch.deletions !== null && (
              <div>
                <span style={{ color: "var(--success)" }}>+{branch.additions}</span>{" "}
                <span style={{ color: "var(--danger)" }}>-{branch.deletions}</span>
                {branch.changedFiles !== null && ` in ${branch.changedFiles} file${branch.changedFiles === 1 ? "" : "s"}`}
              </div>
            )}
          </div>
        </div>
        <div className="text-right text-xs text-muted">
          {isMerged ? (
            <div>
              Merged <span className="font-semibold text-foreground">{fmtDate(mergedAt!)}</span>
            </div>
          ) : (
            <div>
              Open <span className="font-semibold text-foreground">{lifespanDays}d</span>
            </div>
          )}
          <div>{lifespanDays}d {isMerged ? "after creation" : "so far"}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 p-6 sm:grid-cols-4">
        <StatCard value={branch.commitCount} label="Commits" />
        <StatCard value={contributorCount} label="Contributors" />
        <StatCard value={`${lifespanDays}d`} label="Lifespan" />
        {isMerged ? (
          <StatCard value={`${lifespanDays}d`} label="Time to merge" />
        ) : (
          <StatCard
            value={loading ? "—" : (aheadBehind?.behindBy ?? "—")}
            label="Behind main"
            valueColor={aheadBehind && aheadBehind.behindBy > 0 ? "var(--warning)" : undefined}
          />
        )}
      </div>

      {error && <p className="px-6 pb-4 text-sm" style={{ color: "var(--danger)" }}>{error}</p>}

      {loading ? (
        <p className="px-6 pb-6 text-sm text-muted-faint">Loading commit history&hellip;</p>
      ) : (
        <>
          <p className="mb-2 px-6 text-[11px] uppercase tracking-wide text-muted">
            Contributors &middot; click to filter commits below
          </p>
          <div className="flex flex-wrap gap-2 px-6 pb-5">
            {(contributors ?? []).map((c) => {
              const key = c.login ?? c.name ?? "unknown";
              const selected = selectedAuthor === key;
              return (
                <button
                  key={key}
                  onClick={() => {
                    setSelectedAuthor(selected ? null : key);
                    setPage(1);
                  }}
                  className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs ${
                    selected
                      ? "border-accent bg-accent/10 text-accent-ink dark:text-accent"
                      : "border-border hover:border-accent"
                  }`}
                >
                  {c.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element -- GitHub avatar, external host
                    <img src={c.avatar} alt="" className="h-5 w-5 rounded-full" />
                  ) : (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[9px] font-semibold text-white">
                      {initials(c.name ?? key)}
                    </span>
                  )}
                  {c.name ?? c.login ?? "unknown"}
                  <span className="font-mono text-[11px] text-muted-faint">
                    {c.count} {c.count === 1 ? "commit" : "commits"}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-3 px-6 pb-2">
            <p className="text-[11px] uppercase tracking-wide text-muted">
              Commits &middot; {selectedAuthor ? `filtered to ${selectedAuthor}` : "all"} ({filtered.length})
            </p>
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="search message or SHA…"
              className="w-48 rounded-full border border-border bg-surface-sunken px-2.5 py-1 text-xs outline-none focus:border-accent"
            />
          </div>

          <div className="border-t border-border">
            {pageRows.length === 0 && <p className="px-6 py-6 text-sm text-muted-faint">No commits match.</p>}
            {pageRows.map((c) => (
              <button
                key={c.sha}
                onClick={() => onOpenCommit(c.sha)}
                className="grid w-full grid-cols-[78px_24px_1fr_140px_110px] items-center gap-3 border-b border-border px-6 py-2.5 text-left text-sm hover:bg-surface-sunken"
              >
                <span className="w-fit rounded bg-surface-sunken px-1.5 py-0.5 font-mono text-[11px] text-muted">
                  {c.sha.slice(0, 7)}
                </span>
                {c.author_avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element -- GitHub avatar, external host
                  <img src={c.author_avatar} alt="" className="h-5 w-5 rounded-full" />
                ) : (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[9px] font-semibold text-white">
                    {initials(c.author_name ?? authorKey(c))}
                  </span>
                )}
                <span className="truncate">{c.message.split("\n")[0]}</span>
                <span className="truncate text-xs text-muted">{c.author_login ?? c.author_name ?? "unknown"}</span>
                <span className="text-right font-mono text-[11px] text-muted-faint">
                  {c.timestamp ? fmtDate(new Date(c.timestamp)) : ""}
                </span>
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between px-6 py-4 text-xs text-muted">
            <span>
              Showing {pageRows.length} of {filtered.length} &middot; page {page} of {pageCount}
            </span>
            <div className="flex gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="rounded-full border border-border px-3 py-1 disabled:opacity-30 hover:border-accent hover:text-accent-ink dark:hover:text-accent"
              >
                &larr; Prev
              </button>
              <button
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                disabled={page >= pageCount}
                className="rounded-full border border-border px-3 py-1 disabled:opacity-30 hover:border-accent hover:text-accent-ink dark:hover:text-accent"
              >
                Next &rarr;
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function StatCard({ value, label, valueColor }: { value: string | number; label: string; valueColor?: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface-sunken px-4 py-3">
      <div className="font-mono text-xl font-semibold" style={valueColor ? { color: valueColor } : undefined}>
        {value}
      </div>
      <div className="mt-0.5 text-[10px] uppercase tracking-wide text-muted">{label}</div>
    </div>
  );
}
