"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TooltipContentProps } from "recharts/types/component/Tooltip";
import type { DailyPoint } from "@/lib/trend";

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function ChartTooltip({ active, payload, label }: TooltipContentProps) {
  if (!active || !payload?.length || typeof label !== "string") return null;
  return (
    <div className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs shadow-card">
      <div className="font-medium text-foreground">{formatDay(label)}</div>
      <div className="text-muted-faint">{payload[0].value} commits</div>
    </div>
  );
}

/**
 * Real bar chart (axis + hover tooltip) replacing the plain sparkline for
 * the dashboard's commit trend — first piece of the visual-redesign
 * direction (see the Visual Redesign Direction doc). Client component:
 * recharts measures its container and reacts to hover, both client-only.
 */
export function CommitTrendChart({ points, className }: { points: DailyPoint[]; className?: string }) {
  if (points.length === 0) {
    return (
      <div className={`flex items-center justify-center text-xs text-muted-faint ${className ?? ""}`}>
        No commits yet
      </div>
    );
  }

  return (
    <div className={className}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={points} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.6} />
          <XAxis
            dataKey="bucketStart"
            tickFormatter={formatDay}
            tick={{ fontSize: 10, fill: "var(--muted-faint)" }}
            axisLine={{ stroke: "var(--border)" }}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={24}
          />
          <YAxis hide allowDecimals={false} />
          <Tooltip content={ChartTooltip} cursor={{ fill: "var(--surface-sunken)" }} />
          <Bar dataKey="value" fill="var(--accent)" radius={[3, 3, 0, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
