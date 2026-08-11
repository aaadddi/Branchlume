"use client";

import { useEffect, useMemo, useState } from "react";

type MainCommit = {
  sha: string | null;
  type: string;
  author_login: string | null;
  author_name: string | null;
  timestamp: string;
  message_summary: string | null;
};

type Contributor = { login: string | null; name: string | null; count: number };

const DEBOUNCE_MS = 300;

const fmtDate = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" });

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "")).toUpperCase();
}

export function MainBranchPanel({
  repoId,
  commitCount,
  onClose,
  onOpenCommit,
}: {
  repoId: string;
  commitCount: number;
  onClose: () => void;
  onOpenCommit: (sha: string) => void;
}) {
  const [commits, setCommits] = useState<MainCommit[] | null>(null);
  const [total, setTotal] = useState(0);
  const [contributors, setContributors] = useState<Contributor[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedAuthor, setSelectedAuthor] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => {
      setLoading(true);
      const params = new URLSearchParams({ page: String(page) });
      if (query.trim()) params.set("q", query.trim());
      if (selectedAuthor) params.set("author", selectedAuthor);
      fetch(`/api/repos/${repoId}/main-commits?${params}`)
        .then((res) => {
          if (!res.ok) throw new Error(`request failed (${res.status})`);
          return res.json();
        })
        .then((data) => {
          setCommits(data.commits);
          setTotal(data.total);
          setContributors((prev) => prev ?? data.contributors);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "failed to load"))
        .finally(() => setLoading(false));
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [repoId, page, query, selectedAuthor]);

  const pageCount = Math.max(1, Math.ceil(total / 20));
  const authorKey = (c: MainCommit) => c.author_login ?? c.author_name ?? "unknown";

  const contributorCount = useMemo(() => contributors?.length ?? 0, [contributors]);

  return (
    <div className="mt-6 overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
      <div className="px-6 pt-4">
        <button onClick={onClose} className="mb-3 text-xs text-muted hover:text-accent-ink dark:hover:text-accent">
          &larr; Back to timeline
        </button>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-6 pb-5">
        <div>
          <span className="font-mono text-lg font-semibold text-accent-ink dark:text-accent">main</span>
          <p className="mt-2 text-xs text-muted">The repo&rsquo;s default branch — full history, no merge/lifespan stats apply.</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 p-6">
        <div className="rounded-xl border border-border bg-surface-sunken px-4 py-3">
          <div className="font-mono text-xl font-semibold">{commitCount.toLocaleString()}</div>
          <div className="mt-0.5 text-[10px] uppercase tracking-wide text-muted">Commits</div>
        </div>
        <div className="rounded-xl border border-border bg-surface-sunken px-4 py-3">
          <div className="font-mono text-xl font-semibold">{contributorCount || "—"}</div>
          <div className="mt-0.5 text-[10px] uppercase tracking-wide text-muted">Top contributors</div>
        </div>
      </div>

      {error && <p className="px-6 pb-4 text-sm" style={{ color: "var(--danger)" }}>{error}</p>}

      {contributors && contributors.length > 0 && (
        <>
          <p className="mb-2 px-6 text-[11px] uppercase tracking-wide text-muted">
            Contributors &middot; click to filter commits below
          </p>
          <div className="flex flex-wrap gap-2 px-6 pb-5">
            {contributors.map((c) => {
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
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[9px] font-semibold text-white">
                    {initials(c.name ?? key)}
                  </span>
                  {c.name ?? c.login ?? "unknown"}
                  <span className="font-mono text-[11px] text-muted-faint">
                    {c.count} {c.count === 1 ? "commit" : "commits"}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}

      <div className="flex items-center justify-between gap-3 px-6 pb-2">
        <p className="text-[11px] uppercase tracking-wide text-muted">
          Commits {selectedAuthor ? `· filtered to ${selectedAuthor}` : ""} ({total.toLocaleString()})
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
        {loading && !commits && <p className="px-6 py-6 text-sm text-muted-faint">Loading commit history&hellip;</p>}
        {commits && commits.length === 0 && <p className="px-6 py-6 text-sm text-muted-faint">No commits match.</p>}
        {commits?.map((c) => (
          <button
            key={c.sha}
            onClick={() => c.sha && onOpenCommit(c.sha)}
            className="grid w-full grid-cols-[78px_1fr_140px_110px] items-center gap-3 border-b border-border px-6 py-2.5 text-left text-sm hover:bg-surface-sunken"
          >
            <span className="w-fit rounded bg-surface-sunken px-1.5 py-0.5 font-mono text-[11px] text-muted">
              {c.sha?.slice(0, 7)}
            </span>
            <span className="truncate">{c.message_summary ?? c.type}</span>
            <span className="truncate text-xs text-muted">{authorKey(c)}</span>
            <span className="text-right font-mono text-[11px] text-muted-faint">{fmtDate(new Date(c.timestamp))}</span>
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between px-6 py-4 text-xs text-muted">
        <span>
          Page {page} of {pageCount}
          {loading && <span className="ml-2 animate-pulse text-accent-ink dark:text-accent">loading&hellip;</span>}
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
    </div>
  );
}
