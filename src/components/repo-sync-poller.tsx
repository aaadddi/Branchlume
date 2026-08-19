"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { SyncStatus } from "@/components/status-pill";

const POLL_INTERVAL_MS = 3000;

/**
 * Renders nothing — polls this repo's sync status while one is in flight
 * (initial sync or a resync) and refreshes the page once it lands, so
 * landing data (or a failure) shows up on its own instead of requiring a
 * manual reload. Mirrors the dashboard's RepoSyncStatus polling, just
 * without that component's own status pill (this page already has one via
 * RepoShell) — it only needs the side effect.
 */
export function RepoSyncPoller({ repoId, status }: { repoId: string; status: SyncStatus }) {
  const router = useRouter();

  useEffect(() => {
    if (status !== "syncing" && status !== "pending") return;

    let cancelled = false;
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/repos/${repoId}/status`);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (data.status !== "syncing" && data.status !== "pending") {
          clearInterval(interval);
          if (!cancelled) router.refresh();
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

  return null;
}
