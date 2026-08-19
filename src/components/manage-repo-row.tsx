"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { relativeTime } from "@/lib/format";
import { repoIconColor } from "@/lib/repo-color";

export type ManageRepo = {
  repoId: string;
  owner: string;
  name: string;
  isPrivate: boolean;
  archivedAt: Date | null;
  lastSyncedAt: Date | null;
  aiEnabled: boolean;
};

/** One row on the Manage Repos page — archive/unarchive is one click, delete needs a second confirming click (no modal library in this codebase, so this is the lightweight equivalent for an irreversible action). */
export function ManageRepoRow({
  repo,
  archiveAction,
  unarchiveAction,
  deleteAction,
  setAiEnabledAction,
}: {
  repo: ManageRepo;
  archiveAction: () => Promise<void>;
  unarchiveAction: () => Promise<void>;
  deleteAction: () => Promise<void>;
  setAiEnabledAction: (enabled: boolean) => Promise<void>;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex items-center gap-3 border-t border-border py-3 first:border-t-0">
      <span
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white"
        style={{ backgroundColor: repoIconColor(`${repo.owner}/${repo.name}`) }}
      >
        {repo.name.slice(0, 1).toUpperCase()}
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <Link href={`/repos/${repo.repoId}`} className="truncate text-sm font-medium hover:underline">
            {repo.owner}/{repo.name}
          </Link>
          {repo.isPrivate && (
            <span className="shrink-0 rounded-full border border-border px-1.5 py-0.5 text-[10px] text-muted">
              private
            </span>
          )}
          {repo.archivedAt && (
            <span className="shrink-0 rounded-full bg-surface-sunken px-1.5 py-0.5 text-[10px] font-medium text-muted-faint">
              archived
            </span>
          )}
        </div>
        <div className="truncate text-xs text-muted-faint">
          {repo.archivedAt
            ? `Archived ${relativeTime(repo.archivedAt)} — stopped syncing`
            : repo.lastSyncedAt
              ? `Last synced ${relativeTime(repo.lastSyncedAt)}`
              : "Not synced yet"}
        </div>
      </div>

      {/* AI opt-in. Deliberately a plain, un-emphasized control rather than a
          prominent call to action — turning it on means this repo's source
          code gets sent to a model provider, so it should read as a
          deliberate choice, not a feature to be nudged into. */}
      {!repo.archivedAt && (
        <button
          type="button"
          disabled={pending}
          onClick={() => startTransition(() => setAiEnabledAction(!repo.aiEnabled))}
          title={
            repo.aiEnabled
              ? "AI digests are on — this repo's diffs are sent to Gemini"
              : "Turn on AI digests — sends this repo's diffs to Gemini"
          }
          className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${
            repo.aiEnabled
              ? "border-accent text-accent-ink dark:text-accent"
              : "border-border text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
          }`}
        >
          {repo.aiEnabled ? "AI on" : "AI off"}
        </button>
      )}

      {repo.archivedAt ? (
        <button
          type="button"
          disabled={pending}
          onClick={() => startTransition(unarchiveAction)}
          className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-accent-ink disabled:opacity-50 dark:hover:text-accent"
        >
          {pending ? "Unarchiving…" : "Unarchive"}
        </button>
      ) : (
        <button
          type="button"
          disabled={pending}
          onClick={() => startTransition(archiveAction)}
          className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-accent-ink disabled:opacity-50 dark:hover:text-accent"
        >
          {pending ? "Archiving…" : "Archive"}
        </button>
      )}

      {confirmingDelete ? (
        <span className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={pending}
            onClick={() => startTransition(deleteAction)}
            className="rounded-lg bg-danger px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            {pending ? "Deleting…" : "Confirm delete"}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => setConfirmingDelete(false)}
            className="rounded-lg px-2 py-1.5 text-xs font-medium text-muted hover:text-foreground disabled:opacity-50"
          >
            Cancel
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => setConfirmingDelete(true)}
          className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-danger hover:text-danger"
        >
          Delete
        </button>
      )}
    </div>
  );
}
