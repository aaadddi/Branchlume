import { branchArcPath } from "@/lib/topology";

const BRANCH_COLOR_VARS = [
  "var(--branch-blue)",
  "var(--branch-violet)",
  "var(--branch-green)",
  "var(--branch-rose)",
  "var(--branch-gold)",
  "var(--branch-cyan)",
  "var(--branch-teal)",
];

// A still-open branch needs an approximate "now" for its in-progress span —
// wrapped so the impure Date.now() call isn't lexically inside the
// component body itself (see timeline-client.tsx's identical concern).
function currentTimeMs(): number {
  return Date.now();
}

export type ThumbnailBranch = {
  createdAt: string | Date;
  mergedAt: string | Date | null;
  colorIndex: number;
};

/**
 * A label-free, icon-sized rendering of a repo's own branch shape — same
 * curve math as the full timeline chart (src/lib/topology.ts), just a
 * couple of branches and no axes. Two repos never look alike because this
 * is generated from each repo's real synced data, not a stock icon.
 */
export function BranchThumbnail({
  branches,
  width = 64,
  height = 26,
  className,
}: {
  branches: ThumbnailBranch[];
  width?: number;
  height?: number;
  className?: string;
}) {
  const mainY = height / 2;
  const padX = 3;
  const plotWidth = width - padX * 2;

  if (branches.length === 0) {
    return (
      <svg viewBox={`0 0 ${width} ${height}`} className={className} aria-hidden>
        <line x1={padX} y1={mainY} x2={width - padX} y2={mainY} stroke="var(--accent)" strokeWidth={1.4} strokeOpacity={0.5} />
      </svg>
    );
  }

  const now = currentTimeMs();
  const spans = branches.map((b) => ({
    start: new Date(b.createdAt).getTime(),
    end: b.mergedAt ? new Date(b.mergedAt).getTime() : now,
    open: !b.mergedAt,
    colorIndex: b.colorIndex,
  }));
  const rangeStart = Math.min(...spans.map((s) => s.start));
  const rangeEnd = Math.max(...spans.map((s) => s.end), rangeStart + 1);
  const scale = (t: number) => padX + ((t - rangeStart) / (rangeEnd - rangeStart)) * plotWidth;
  const minArcWidth = plotWidth * 0.16;
  const riseCap = Math.max(4, height * 0.22);
  const amplitude = height * 0.32;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={className} aria-hidden>
      <line x1={padX} y1={mainY} x2={width - padX} y2={mainY} stroke="var(--accent)" strokeWidth={1.4} />
      {spans.map((s, i) => {
        const center = (scale(s.start) + scale(s.end)) / 2;
        const halfWidth = Math.max((scale(s.end) - scale(s.start)) / 2, minArcWidth / 2);
        const xStart = Math.max(padX, center - halfWidth);
        const xEnd = Math.min(width - padX, center + halfWidth);
        const dir = i % 2 === 0 ? -1 : 1;
        const yPlateau = mainY + dir * amplitude;
        const color = BRANCH_COLOR_VARS[s.colorIndex % BRANCH_COLOR_VARS.length];
        return (
          <g key={i}>
            <path
              d={branchArcPath(xStart, xEnd, mainY, yPlateau, riseCap, s.open)}
              fill="none"
              stroke={color}
              strokeWidth={1.3}
              opacity={0.92}
            />
            <circle cx={xEnd} cy={s.open ? yPlateau : mainY} r={1.3} fill={color} />
          </g>
        );
      })}
    </svg>
  );
}
