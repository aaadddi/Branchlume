const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// How long to wait before re-checking a repo, based on how long ago its most
// recent real activity was — checked in order, first match wins. Anything
// older than the last tier's window falls through to DEFAULT_INTERVAL_MS.
// Tune freely; consumed only by nextSyncDueAt below.
//
// The top tier used to be "active within 1 day -> check hourly," which is
// too coarse for a repo under genuinely active, same-session development —
// a PR opened minutes ago could sit invisible for up to an hour. Added a
// tighter tier for that case specifically. Also lowered the resync-scan
// worker's own tick interval to match (see SCAN_INTERVAL_MS,
// resync-scan-worker.ts) — a due-interval shorter than the scan's own tick
// cadence doesn't actually get checked any sooner than the next tick.
const TIERS: ReadonlyArray<{ activeWithinMs: number; intervalMs: number }> = [
  { activeWithinMs: 1 * HOUR, intervalMs: 10 * MINUTE },
  { activeWithinMs: 1 * DAY, intervalMs: 1 * HOUR },
  { activeWithinMs: 7 * DAY, intervalMs: 6 * HOUR },
  { activeWithinMs: 30 * DAY, intervalMs: 1 * DAY },
];
const DEFAULT_INTERVAL_MS = 7 * DAY;

/**
 * When a synced repo should next be checked by the resync scanner.
 * `lastActivityAt` (real commit/merge/PR activity) drives which tier applies;
 * `lastSyncedAt` (when we last checked) anchors the actual due time — a quiet
 * repo we just checked isn't due again until its (long) interval elapses,
 * even though its activity itself is old.
 */
export function nextSyncDueAt(repo: { lastSyncedAt: Date; lastActivityAt: Date | null }): Date {
  const referenceAge = Date.now() - (repo.lastActivityAt ?? repo.lastSyncedAt).getTime();
  const tier = TIERS.find((t) => referenceAge <= t.activeWithinMs);
  const intervalMs = tier?.intervalMs ?? DEFAULT_INTERVAL_MS;
  return new Date(repo.lastSyncedAt.getTime() + intervalMs);
}
