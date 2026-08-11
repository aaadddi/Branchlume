"use client";

import { useMemo, useState, useTransition } from "react";

type GithubRepo = {
  owner: string;
  name: string;
  isPrivate: boolean;
  description: string | null;
  pushedAt: string | null;
  stars: number;
};

type FetchState = "idle" | "loading" | "loaded" | "error";

/**
 * The dashboard's only path to a GitHub API call — fetching the user's repo
 * list is deferred until this panel is opened, instead of happening on
 * every dashboard load.
 */
export function SyncRepoPanel({
  syncedKeys,
  syncAction,
  manualAction,
}: {
  syncedKeys: string[];
  syncAction: (owner: string, name: string, isPrivate: boolean) => Promise<void>;
  manualAction: (formData: FormData) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<FetchState>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [repos, setRepos] = useState<GithubRepo[]>([]);
  const [query, setQuery] = useState("");
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const syncedSet = useMemo(() => new Set(syncedKeys), [syncedKeys]);

  async function handleOpen() {
    setOpen(true);
    if (state !== "idle") return;
    setState("loading");
    try {
      const res = await fetch("/api/me/repos");
      const data = await res.json();
      if (!res.ok) {
        setErrorMessage(
          data.error === "no-github-token"
            ? "No GitHub account connected — try reconnecting GitHub."
            : "Couldn't load your GitHub repos — try reconnecting GitHub."
        );
        setState("error");
        return;
      }
      setRepos(data.repos as GithubRepo[]);
      setState("loaded");
    } catch {
      setErrorMessage("Couldn't load your GitHub repos — try reconnecting GitHub.");
      setState("error");
    }
  }

  function handleSync(owner: string, name: string, isPrivate: boolean) {
    setSyncingKey(`${owner}/${name}`);
    startTransition(async () => {
      await syncAction(owner, name, isPrivate);
    });
  }

  const filtered = query
    ? repos.filter((r) => `${r.owner}/${r.name}`.toLowerCase().includes(query.toLowerCase()))
    : repos;

  return (
    <div className="mb-8">
      <button
        type="button"
        onClick={() => (open ? setOpen(false) : handleOpen())}
        className="rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background"
      >
        {open ? "Close" : "+ Sync a repo"}
      </button>

      {open && (
        <div className="mt-4 rounded-2xl border border-border bg-surface p-4 shadow-card sm:p-5">
          <form action={manualAction} className="mb-5 flex gap-2">
            <input
              name="url"
              required
              placeholder="Paste any public repo: github.com/owner/repo"
              className="flex-1 rounded-full border border-border bg-surface px-4 py-2.5 text-sm outline-none focus:border-accent"
            />
            <button type="submit" className="rounded-full bg-foreground px-4 py-2.5 text-sm font-medium text-background">
              Sync
            </button>
          </form>

          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-faint">Your GitHub repos</p>
            {state === "loaded" && repos.length > 5 && (
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter…"
                className="w-36 rounded-full border border-border bg-surface px-3 py-1 text-xs outline-none focus:border-accent"
              />
            )}
          </div>

          {state === "loading" && <p className="px-1 py-3 text-sm text-muted">Loading your GitHub repos…</p>}

          {state === "error" && (
            <p className="rounded-xl border border-border px-3 py-2 text-sm" style={{ color: "var(--danger)" }}>
              {errorMessage}
            </p>
          )}

          {state === "loaded" && (
            <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">
              {filtered.map((r) => {
                const key = `${r.owner}/${r.name}`;
                const synced = syncedSet.has(key);
                return (
                  <div key={key} className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-background/50">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{key}</span>
                        {r.isPrivate && (
                          <span className="shrink-0 rounded-full border border-border px-1.5 py-0.5 text-[10px] text-muted">
                            private
                          </span>
                        )}
                      </div>
                      {r.description && <div className="truncate text-xs text-muted">{r.description}</div>}
                    </div>
                    {synced ? (
                      <span className="shrink-0 text-xs font-medium text-muted-faint">Synced</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSync(r.owner, r.name, r.isPrivate)}
                        disabled={syncingKey === key}
                        className="shrink-0 rounded-full border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-accent-ink disabled:opacity-50 dark:hover:text-accent"
                      >
                        {syncingKey === key ? "Syncing…" : "Sync"}
                      </button>
                    )}
                  </div>
                );
              })}
              {filtered.length === 0 && <p className="px-1 py-3 text-center text-sm text-muted-faint">No repos match.</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
