"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { StatusPill, type SyncStatus } from "@/components/status-pill";

const POLL_INTERVAL_MS = 3000;

/**
 * Shows a spinner-style status pill for a repo that's still syncing, polling
 * until it's done, then swaps to a View link — a full router refresh at that
 * point also picks up the repo's thumbnail/sparkline data and makes the card
 * clickable. Polling stops on "failed" too (it's a dead end, not a
 * transient step — nothing will change without a retry), surfacing the
 * error as a tooltip and a manual retry button instead of spinning forever.
 */
export function RepoSyncStatus({ repoId, initialStatus }: { repoId: string; initialStatus: SyncStatus }) {
  const [status, setStatus] = useState<SyncStatus>(initialStatus);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const router = useRouter();

  useEffect(() => {
    if (status === "synced" || status === "failed") return;

    let cancelled = false;
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/repos/${repoId}/status`);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (data.status === "synced") {
          clearInterval(interval);
          if (!cancelled) router.refresh();
        } else {
          setStatus(data.status as SyncStatus);
          setError(data.error ?? null);
        }
      } catch {
        // transient — try again next tick
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [repoId, status, router]);

  async function handleRetry(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setRetrying(true);
    try {
      const res = await fetch(`/api/repos/${repoId}/resync`, { method: "POST" });
      if (res.ok) {
        setStatus("syncing");
        setError(null);
      }
    } finally {
      setRetrying(false);
    }
  }

  // Not a <Link> — the parent RepoCard already wraps the whole card in an
  // <a> once status is "synced", and nesting anchors is invalid HTML.
  if (status === "synced") {
    return <span className="text-xs font-medium text-accent-ink dark:text-accent">View &rarr;</span>;
  }

  if (status === "failed") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5">
        <StatusPill status={status} title={error ?? undefined} />
        <button
          type="button"
          onClick={handleRetry}
          disabled={retrying}
          className="text-xs font-medium text-muted underline decoration-dotted hover:text-foreground disabled:opacity-50"
        >
          {retrying ? "Retrying…" : "Retry"}
        </button>
      </span>
    );
  }

  return <StatusPill status={status} />;
}
