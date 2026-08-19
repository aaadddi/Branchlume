"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export type RangeKey = "all" | "day" | "week" | "month" | "year" | "custom";

const OPTIONS: Array<{ key: RangeKey; label: string }> = [
  { key: "all", label: "All time" },
  { key: "day", label: "Today" },
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
  { key: "year", label: "This year" },
  { key: "custom", label: "Custom range…" },
];

/**
 * Filters the Activity feed and Overview's trend/stats (the two widgets
 * that are actually date-shaped — see the Dashboard Widgets Planning doc's
 * scope note). Everything else on the dashboard (Needs Attention, Open
 * PRs, Sync Health, Stale Branches/Issues, Repos, Pinned Repos) shows
 * current state as of right now, which a date range doesn't have an
 * obvious meaning for, so those stay untouched regardless of this filter.
 *
 * State lives in the URL (?range=&from=&to=), not client state — a plain
 * server-rendered page reacting to a search param, same pattern as the
 * issues tab's open/closed toggle, rather than a client-fetched widget.
 */
export function DashboardDateFilter({
  range,
  from,
  to,
}: {
  range: RangeKey;
  from?: string;
  to?: string;
}) {
  const router = useRouter();
  const [showCustom, setShowCustom] = useState(range === "custom");
  const [customFrom, setCustomFrom] = useState(from ?? "");
  const [customTo, setCustomTo] = useState(to ?? "");

  function apply(key: RangeKey, f?: string, t?: string) {
    const params = new URLSearchParams();
    if (key !== "all") params.set("range", key);
    if (key === "custom" && f) params.set("from", f);
    if (key === "custom" && t) params.set("to", t);
    router.push(params.toString() ? `/dashboard?${params}` : "/dashboard");
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select
        value={range}
        onChange={(e) => {
          const key = e.target.value as RangeKey;
          setShowCustom(key === "custom");
          if (key !== "custom") apply(key);
        }}
        className="rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted-faint outline-none hover:border-accent focus:border-accent"
      >
        {OPTIONS.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </select>
      {showCustom && (
        <>
          <input
            type="date"
            value={customFrom}
            onChange={(e) => setCustomFrom(e.target.value)}
            className="rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-muted-faint outline-none focus:border-accent"
          />
          <span className="text-xs text-muted-faint">to</span>
          <input
            type="date"
            value={customTo}
            onChange={(e) => setCustomTo(e.target.value)}
            className="rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-muted-faint outline-none focus:border-accent"
          />
          <button
            onClick={() => apply("custom", customFrom, customTo)}
            disabled={!customFrom || !customTo}
            className="rounded-full border border-accent px-3 py-1 text-xs font-medium text-accent-ink disabled:opacity-40 dark:text-accent"
          >
            Apply
          </button>
        </>
      )}
    </div>
  );
}
