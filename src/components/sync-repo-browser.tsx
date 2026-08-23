"use client";

import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import { FREE_TIER_REPO_LIMIT, REPO_LIMITS, type SyncActionResult } from "@/lib/sync-limits";

type GithubRepo = {
  owner: string;
  name: string;
  isPrivate: boolean;
  description: string | null;
  pushedAt: string | null;
  stars: number;
  installationId?: string;
};

type FetchState = "idle" | "loading" | "loaded" | "error";

const SYNC_ERROR_MESSAGES: Record<Extract<SyncActionResult, { ok: false }>["error"], string> = {
  // No longer promises a premium plan is "coming" — there is one, with a
  // stated number, so the message can say what to do about it.
  limit_reached: `You've hit the free plan's limit of ${FREE_TIER_REPO_LIMIT} synced repos. Remove one to add another, or upgrade to Pro for ${REPO_LIMITS.pro}.`,
  unauthenticated: "Sign in to sync a repo.",
  invalid_input: "That doesn't look like a GitHub repo — try owner/repo or a full URL.",
};

/** Full-page repo picker at /sync — fetches the user's GitHub repos as soon as it mounts. */
export function SyncRepoBrowser({
  syncedKeys,
  syncAction,
  manualAction,
}: {
  syncedKeys: string[];
  syncAction: (owner: string, name: string, isPrivate: boolean, installationId?: string) => Promise<SyncActionResult>;
  manualAction: (prevState: SyncActionResult | null, formData: FormData) => Promise<SyncActionResult>;
}) {
  const [state, setState] = useState<FetchState>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [repos, setRepos] = useState<GithubRepo[]>([]);
  const [query, setQuery] = useState("");
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [formState, formAction, formPending] = useActionState(manualAction, null);

  const syncedSet = useMemo(() => new Set(syncedKeys), [syncedKeys]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setState("loading");
      try {
        const res = await fetch("/api/me/repos");
        const data = await res.json();
        if (cancelled) return;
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
        if (!cancelled) {
          setErrorMessage("Couldn't load your GitHub repos — try reconnecting GitHub.");
          setState("error");
        }
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  function handleSync(owner: string, name: string, isPrivate: boolean, installationId?: string) {
    setSyncingKey(`${owner}/${name}`);
    setPickerError(null);
    startTransition(async () => {
      const result = await syncAction(owner, name, isPrivate, installationId);
      if (!result.ok) setPickerError(SYNC_ERROR_MESSAGES[result.error]);
      setSyncingKey(null);
    });
  }

  const filtered = query
    ? repos.filter((r) => `${r.owner}/${r.name}`.toLowerCase().includes(query.toLowerCase()))
    : repos;

  return (
    <div className="mx-auto max-w-2xl">
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6">
        <form action={formAction} className="mb-2 flex gap-2">
          <input
            name="url"
            required
            disabled={formPending}
            placeholder="Paste any public repo: github.com/owner/repo"
            className="flex-1 rounded-lg border border-border bg-surface px-4 py-2.5 text-sm outline-none focus:border-accent disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={formPending}
            className="rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-50"
          >
            {formPending ? "Syncing…" : "Sync"}
          </button>
        </form>
        {formState?.ok === false && (
          <p className="mb-3 text-xs" style={{ color: "var(--danger)" }}>
            {SYNC_ERROR_MESSAGES[formState.error]}
          </p>
        )}

        <div className="mb-3 mt-3 flex items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-faint">Your GitHub repos</p>
          {state === "loaded" && repos.length > 5 && (
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter…"
              className="w-36 rounded-lg border border-border bg-surface px-3 py-1 text-xs outline-none focus:border-accent"
            />
          )}
        </div>

        {pickerError && (
          <p className="mb-2 px-1 text-xs" style={{ color: "var(--danger)" }}>
            {pickerError}
          </p>
        )}

        {state === "loading" && <p className="px-1 py-3 text-sm text-muted">Loading your GitHub repos…</p>}

        {state === "error" && (
          <p className="rounded-xl border border-border px-3 py-2 text-sm" style={{ color: "var(--danger)" }}>
            {errorMessage}
          </p>
        )}

        {state === "loaded" && (
          <div className="flex max-h-[28rem] flex-col gap-1 overflow-y-auto">
            {filtered.map((r) => {
              const key = `${r.owner}/${r.name}`;
              const synced = syncedSet.has(key);
              return (
                <div key={key} className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-background/50">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">{key}</span>
                      <span
                        className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                        style={
                          r.isPrivate
                            ? { backgroundColor: "color-mix(in srgb, var(--branch-gold) 15%, transparent)", color: "var(--branch-gold)" }
                            : { backgroundColor: "var(--surface-sunken)", color: "var(--muted-faint)" }
                        }
                      >
                        {r.isPrivate ? "Private" : "Public"}
                      </span>
                    </div>
                    {r.description && <div className="truncate text-xs text-muted">{r.description}</div>}
                  </div>
                  {synced ? (
                    <span className="shrink-0 text-xs font-medium text-muted-faint">Synced</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSync(r.owner, r.name, r.isPrivate, r.installationId)}
                      disabled={syncingKey === key}
                      className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-accent-ink disabled:opacity-50 dark:hover:text-accent"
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
    </div>
  );
}
