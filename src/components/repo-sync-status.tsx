"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { StatusPill, type SyncStatus } from "@/components/status-pill";

const POLL_INTERVAL_MS = 3000;

/** Shows a spinner-style status pill for a repo that's still syncing, polling until it's done, then swaps to a View link — a full router refresh at that point also picks up the repo's thumbnail/sparkline data and makes the card clickable. */
export function RepoSyncStatus({ repoId, initialStatus }: { repoId: string; initialStatus: SyncStatus }) {
  const [status, setStatus] = useState<SyncStatus>(initialStatus);
  const router = useRouter();

  useEffect(() => {
    if (initialStatus === "synced") return;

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
        }
      } catch {
        // transient — try again next tick
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [repoId, initialStatus, router]);

  // Not a <Link> — the parent RepoCard already wraps the whole card in an
  // <a> once status is "synced", and nesting anchors is invalid HTML.
  if (status === "synced") {
    return <span className="text-xs font-medium text-accent-ink dark:text-accent">View &rarr;</span>;
  }

  return <StatusPill status={status} />;
}
