"use client";

import { useEffect, useState } from "react";
import { relativeTime } from "@/lib/format";
import { repoIconColor } from "@/lib/repo-color";

export type MainCommit = {
  sha: string | null;
  messageSummary: string | null;
  authorLogin: string | null;
  authorName: string | null;
  authorAvatarUrl: string | null;
  timestamp: string;
};

type BranchCommit = {
  sha: string;
  message: string;
  author_login: string | null;
  author_name: string | null;
  author_avatar: string | null;
  timestamp: string | null;
};

type Row = {
  sha: string;
  message: string;
  authorLogin: string | null;
  authorName: string | null;
  authorAvatar: string | null;
  timestamp: string | null;
};

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "")).toUpperCase();
}

/**
 * Recent commits grouped by branch — a small chip selector, not a navbar
 * (the user was explicit: no new nav). The default branch's commits are
 * server-rendered (already in Postgres, no fetch needed); every other
 * branch is lazy-fetched on click via the same /branch-commits endpoint
 * BranchDetailPanel already uses (cached forever server-side) — bounded to
 * whichever branches are actually clicked, not fetched eagerly for all of
 * them.
 */
export function CommitsPanel({
  repoId,
  owner,
  repoName,
  defaultBranchLabel,
  mainCommits,
  otherBranches,
  moreBranches,
  selected,
  onSelect,
}: {
  repoId: string;
  owner: string;
  repoName: string;
  defaultBranchLabel: string;
  mainCommits: MainCommit[];
  otherBranches: string[];
  /** Every branch not already shown as a chip — the dropdown next to them. */
  moreBranches: string[];
  /** Controlled by the parent (TimelineClient) rather than owned locally —
   * it also drives highlighting that branch's arc in the chart above. */
  selected: string;
  onSelect: (branch: string) => void;
}) {
  // Absence of a key means "not fetched yet" — rendered as loading below.
  // No separate "loading" placeholder value: writing one synchronously at
  // the top of the effect (before the fetch even starts) is exactly the
  // "setState directly in an effect body" pattern React now flags, since it
  // forces an extra render for no real benefit over just treating "missing"
  // as loading in the first place.
  const [cache, setCache] = useState<Record<string, Row[] | "error">>({});

  useEffect(() => {
    if (selected === defaultBranchLabel || cache[selected]) return;
    fetch(`/api/repos/${repoId}/branch-commits?branch=${encodeURIComponent(selected)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`request failed (${res.status})`);
        return res.json();
      })
      .then((data: { commits: BranchCommit[] }) => {
        const rows: Row[] = data.commits
          .slice(-8)
          .reverse()
          .map((c) => ({
            sha: c.sha,
            message: c.message.split("\n")[0],
            authorLogin: c.author_login,
            authorName: c.author_name,
            authorAvatar: c.author_avatar,
            timestamp: c.timestamp,
          }));
        setCache((c) => ({ ...c, [selected]: rows }));
      })
      .catch(() => setCache((c) => ({ ...c, [selected]: "error" })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  let status: { kind: "ready"; rows: Row[] } | { kind: "loading" } | { kind: "error" };
  if (selected === defaultBranchLabel) {
    status = {
      kind: "ready",
      rows: mainCommits.map((c) => ({
        sha: c.sha ?? "",
        message: c.messageSummary?.split("\n")[0] ?? "",
        authorLogin: c.authorLogin,
        authorName: c.authorName,
        authorAvatar: c.authorAvatarUrl,
        timestamp: c.timestamp,
      })),
    };
  } else {
    const cached = cache[selected];
    status = cached === undefined ? { kind: "loading" } : cached === "error" ? { kind: "error" } : { kind: "ready", rows: cached };
  }

  return (
    // No card chrome of its own — this renders merged into TimelineClient's
    // own bordered card, directly below the chart, not as a separate box.
    <section className="p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">Commits</h2>
      </div>

      {(otherBranches.length > 0 || moreBranches.length > 0) && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => onSelect(defaultBranchLabel)}
            className={`rounded-full border px-2.5 py-1 font-mono text-[11px] ${
              selected === defaultBranchLabel
                ? "border-accent bg-accent/10 text-accent-ink dark:text-accent"
                : "border-border text-muted hover:border-accent"
            }`}
          >
            {defaultBranchLabel}
          </button>
          {otherBranches.map((name) => (
            <button
              key={name}
              onClick={() => onSelect(name)}
              className={`rounded-full border px-2.5 py-1 font-mono text-[11px] ${
                selected === name
                  ? "border-accent bg-accent/10 text-accent-ink dark:text-accent"
                  : "border-border text-muted hover:border-accent"
              }`}
            >
              {name}
            </button>
          ))}
          {moreBranches.length > 0 && (
            <select
              // Reflects the current selection when it came from this
              // dropdown rather than a chip, so picking a branch here
              // doesn't silently revert to showing "More branches…" once
              // its commits load.
              value={moreBranches.includes(selected) ? selected : ""}
              onChange={(e) => {
                if (e.target.value) onSelect(e.target.value);
              }}
              className="rounded-full border border-border bg-transparent px-2.5 py-1 font-mono text-[11px] text-muted outline-none hover:border-accent focus:border-accent"
            >
              <option value="">More branches&hellip;</option>
              {moreBranches.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {status.kind === "loading" && <p className="py-4 text-sm text-muted-faint">Loading commits&hellip;</p>}
      {status.kind === "error" && (
        <p className="py-4 text-sm" style={{ color: "var(--danger)" }}>
          Couldn&rsquo;t load commits for this branch.
        </p>
      )}
      {status.kind === "ready" && status.rows.length === 0 && (
        <p className="py-4 text-sm text-muted-faint">No commits yet.</p>
      )}
      {status.kind === "ready" && status.rows.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {status.rows.map((c) => (
            <li key={c.sha}>
              <a
                href={`https://github.com/${owner}/${repoName}/commit/${c.sha}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-3 py-2.5 hover:bg-surface-sunken"
              >
                {c.authorAvatar ? (
                  // eslint-disable-next-line @next/next/no-img-element -- GitHub avatar, external host
                  <img src={c.authorAvatar} alt="" className="h-6 w-6 shrink-0 rounded-full" />
                ) : (
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white"
                    style={{ backgroundColor: repoIconColor(c.authorLogin ?? c.authorName ?? "unknown") }}
                  >
                    {initials(c.authorName ?? c.authorLogin ?? "?")}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">{c.message || "(no message)"}</span>
                <span className="shrink-0 rounded bg-surface-sunken px-1.5 py-0.5 font-mono text-[11px] text-muted">
                  {c.sha.slice(0, 7)}
                </span>
                <span className="shrink-0 text-xs text-muted-faint">
                  {c.timestamp ? relativeTime(c.timestamp) : ""}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
