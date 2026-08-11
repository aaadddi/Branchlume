export type Granularity = "month" | "week" | "day" | "commit";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const THREE_MONTHS_MS = 90 * DAY_MS;
const TWO_YEARS_MS = 730 * DAY_MS;

/**
 * backend_spec.md §6 granularity contract, enforced server-side:
 *   >2 years        -> month
 *   3 months-2 years -> week
 *   1 week-3 months  -> day
 *   <1 week          -> commit
 */
export function granularityForRange(from: Date, to: Date): Granularity {
  const ms = to.getTime() - from.getTime();
  if (ms > TWO_YEARS_MS) return "month";
  if (ms > THREE_MONTHS_MS) return "week";
  if (ms >= WEEK_MS) return "day";
  return "commit";
}

export function isGranularity(value: string | null): value is Granularity {
  return value === "month" || value === "week" || value === "day" || value === "commit";
}
