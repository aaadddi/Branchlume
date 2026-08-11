import { computeTrend, type DailyPoint } from "@/lib/trend";

/**
 * Line + gradient-fill sparkline over real daily commit counts. `id` must
 * be unique per instance on the page (there's no client-side useId here so
 * this can render in server components too) — pass the repo id or similar.
 */
export function Sparkline({
  id,
  points,
  width = 120,
  height = 32,
  className,
}: {
  id: string;
  points: DailyPoint[];
  width?: number;
  height?: number;
  className?: string;
}) {
  if (points.length < 2) {
    return (
      <svg viewBox={`0 0 ${width} ${height}`} className={className} aria-hidden>
        <line x1={0} y1={height - 4} x2={width} y2={height - 4} stroke="var(--border)" strokeWidth={1.5} />
      </svg>
    );
  }

  const { up } = computeTrend(points);
  const color = up ? "var(--success)" : "var(--danger)";
  const values = points.map((p) => p.value);
  const max = Math.max(...values);
  const min = Math.min(...values);
  const pad = 3;

  const coords = points.map((p, i) => {
    const x = (i / (points.length - 1)) * width;
    const y = height - pad - ((p.value - min) / (max - min || 1)) * (height - pad * 2);
    return [x, y] as const;
  });
  const line = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const area = `${line} L ${width} ${height} L 0 ${height} Z`;
  const gradientId = `spark-fill-${id}`;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={className} preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.32} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} stroke="none" />
      <path d={line} fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
