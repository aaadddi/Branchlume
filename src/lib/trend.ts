/** A single day's value in some real counted series (commits, active contributors, ...). */
export type DailyPoint = { bucketStart: string | Date; value: number };

export type Trend = { up: boolean; label: string };

/**
 * Splits daily points into two halves (recent vs prior) and compares their
 * sums — the same shape of comparison the reference stat cards use
 * ("+13.2% than last week"), but computed from real synced data instead of
 * a fabricated number.
 */
export function computeTrend(points: DailyPoint[]): Trend {
  if (points.length < 2) return { up: true, label: "—" };
  const mid = Math.floor(points.length / 2);
  const prevSum = points.slice(0, mid).reduce((s, p) => s + p.value, 0);
  const currSum = points.slice(mid).reduce((s, p) => s + p.value, 0);
  if (prevSum === 0) {
    return currSum > 0 ? { up: true, label: "new activity" } : { up: true, label: "—" };
  }
  const pct = Math.round(((currSum - prevSum) / prevSum) * 100);
  return { up: pct >= 0, label: `${pct >= 0 ? "+" : ""}${pct}%` };
}
