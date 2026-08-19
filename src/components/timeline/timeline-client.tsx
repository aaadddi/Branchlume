"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { granularityForRange, type Granularity } from "@/lib/granularity";
import { useIsDarkMode } from "@/lib/theme";
import { branchArcPath } from "@/lib/topology";
import { BranchDetailPanel } from "./branch-detail-panel";
import { CommitsPanel, type MainCommit } from "./commits-panel";

export type Bucket = {
  bucketStart: string;
  commitCount: number;
  mergeCount: number;
  uniqueAuthors: number;
};

export type BranchSpineDTO = {
  name: string;
  baseSha: string | null;
  baseRefName: string | null;
  headSha: string | null;
  createdAt: string;
  mergedAt: string | null;
  commitCount: number;
  uniqueAuthors: number;
  significanceScore: number;
  colorIndex: number;
  // Matched from the PullRequest table by head ref name — null when the
  // branch has no known PR (e.g. pushed straight to the ref, or synced
  // before Phase 2 added PR tracking).
  prNumber: number | null;
  checkStatus: "success" | "failure" | "pending" | null;
  reviewDecision: string | null;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
};

export type ReleaseDTO = { name: string; sha: string | null; timestamp: string };

export type CommitRow = {
  sha: string | null;
  type: string;
  author_login: string | null;
  timestamp: string;
  message_summary: string | null;
};

export type CommitDetail = {
  sha: string;
  message: string;
  author: { login: string | null; name: string | null; email: string | null; date: string | null };
  parentShas: string[];
  stats: { additions: number; deletions: number; total: number } | null;
};

type PanelState = { type: "branch"; branch: BranchSpineDTO } | { type: "main" };

// Theme-aware palettes (Tokyo Night for dark) — branch colors are resolved
// from the server-assigned colorIndex against whichever of these is active,
// so a branch's slot stays stable across re-syncs *and* theme toggles.
const LIGHT = {
  main: "#dd6b20",
  branch: ["#3d63c9", "#8c5ce0", "#4f9a3f", "#d1436a", "#a6740a", "#1b8fae", "#1f9483"],
  dim: "#c7cadf",
  dimText: "#9497b8",
  open: "#a6740a",
};
const DARK = {
  main: "#ff9e64",
  branch: ["#7aa2f7", "#bb9af7", "#9ece6a", "#f7768e", "#e0af68", "#7dcfff", "#73daca"],
  dim: "#3b3f5c",
  dimText: "#565f89",
  open: "#e0af68",
};
// The card background — the app's real --surface token, not a hand-picked
// hex, so it actually matches every other card on the page. Was previously
// duplicated per theme in LIGHT/DARK above with a value that drifted from
// the real dark-mode --surface (#191917) toward an unrelated blue-indigo
// tone (#1f2335) — visibly mismatched against the rest of the UI.
const SURFACE = "var(--surface)";

const WIDTH = 1400;
const PAD_X = 60;
const DEBOUNCE_MS = 250;
const DEFAULT_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;
// A minimum window width so a single near-instant branch doesn't collapse
// the default view to something absurdly narrow — but nowhere near a full
// day: that's what made an earlier version of this padding logic
// reintroduce the same dead-space problem it was meant to fix (a 1-day
// floor swamping a 49-minute-wide activity cluster). A couple of hours is
// plenty of room for the arcs' own rendered footprint (MIN_ARC_HALF_WIDTH)
// to breathe without the cluster shrinking to a sliver of the window again.
const MIN_DEFAULT_WINDOW_MS = 2 * 60 * 60 * 1000;

// Branch visibility (frontend_spec.md §4 "Branch visibility logic").
const DEFAULT_VIEW_MAX_BRANCHES = 8;
const SHOW_THRESHOLD_PX = 10;
const HIDE_THRESHOLD_PX = 6;
const MAX_VISIBLE_BRANCHES = 15;
// Fixed minimum on-screen arc footprint regardless of a branch's real
// duration — curve shape stays legible; only the diverge/merge touch
// points shift (symmetrically, around the branch's true time-center) to
// make room. See frontend_spec.md "Minimum visual footprint".
const MIN_ARC_HALF_WIDTH = 25;
// The show/hide threshold checks below have to agree with that same floor —
// otherwise a branch that lived for seconds (a fast squash-merge, say)
// computes an almost-zero raw time-width, gets hidden by the threshold
// check, and never gets the chance to render at its actual (floored, fully
// legible) minimum width at all.
const MIN_ARC_WIDTH_PX = MIN_ARC_HALF_WIDTH * 2;
const DAY_MS = 24 * 60 * 60 * 1000;

// Vertical layout: lanes are assigned dynamically (see laneGeometry below)
// so overlapping branches never share a row and cross each other. Rows are
// capped at MAX_TIERS per side, however many branches overlap — the rest
// fold into "+N" badges instead of ever making the chart taller.
//
// Scaled down from the original 44/66/80/55/32 (~554px tall), further
// trimmed on BOTTOM_MARGIN once the axis line/date labels it was reserving
// room for were removed — the timeline is one panel among several on the
// repo page now (commits, contributors, issues), not the sole focus, so it
// gives up height without losing tier capacity (MAX_TIERS unchanged).
const TOP_MARGIN = 32;
const BOTTOM_MARGIN = 24;
const BASE_AMPLITUDE = 56;
const AMPLITUDE_STEP = 38;
const LABEL_MARGIN = 26;
const ROW_GAP_PX = 14;
const MAX_TIERS = 3;
const amplitudeForTier = (tier: number) => BASE_AMPLITUDE + tier * AMPLITUDE_STEP;
// The chart's vertical half-span is fixed by MAX_TIERS, not by how many
// branches actually render — lane paths and the SVG's own height both
// derive from this one constant so they can never drift apart.
const CHART_HALF_SPAN = amplitudeForTier(MAX_TIERS - 1) + LABEL_MARGIN;
const CHART_HEIGHT = TOP_MARGIN + CHART_HALF_SPAN * 2 + BOTTOM_MARGIN;
const CHART_MAIN_Y = TOP_MARGIN + CHART_HALF_SPAN;

const fmtFull = (d: Date) =>
  d.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" }) +
  " · " +
  d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
const toDateInput = (d: Date) => d.toISOString().slice(0, 10);

const PRESETS: Array<{ label: string; ms: number | null }> = [
  { label: "1W", ms: 7 * DAY_MS },
  { label: "1M", ms: 30 * DAY_MS },
  { label: "3M", ms: 90 * DAY_MS },
  { label: "1Y", ms: 365 * DAY_MS },
  { label: "5Y", ms: 5 * 365 * DAY_MS },
  { label: "All", ms: null },
];

async function fetchTimeline(repoId: string, granularity: Granularity, from: Date, to: Date) {
  const params = new URLSearchParams({
    granularity,
    from: from.toISOString(),
    to: to.toISOString(),
  });
  const res = await fetch(`/api/repos/${repoId}/timeline?${params}`);
  if (!res.ok) throw new Error(`timeline request failed (${res.status})`);
  const served = (res.headers.get("X-Granularity") as Granularity | null) ?? granularity;
  const raw = await res.json();

  // The API responds in snake_case; CommitRow already mirrors that shape,
  // but Bucket is camelCase internally, so aggregate responses need mapping
  // (otherwise fields come back `undefined` and coordinates render as NaN).
  if (served === "commit") {
    return { served, data: raw as CommitRow[] };
  }
  const data: Bucket[] = (
    raw as Array<{ bucket_start: string; commit_count: number; merge_count: number; unique_authors: number }>
  ).map((b) => ({
    bucketStart: b.bucket_start,
    commitCount: b.commit_count,
    mergeCount: b.merge_count,
    uniqueAuthors: b.unique_authors,
  }));
  return { served, data };
}

export function TimelineClient({
  repoId,
  owner,
  repoName,
  windowStart,
  windowEnd,
  now,
  resyncAction,
  initialBuckets,
  branches,
  releases,
  defaultBranchLabel,
  mainCommits,
  commitBranchTabs,
  moreBranches,
}: {
  repoId: string;
  owner: string;
  repoName: string;
  windowStart: string;
  windowEnd: string;
  /** Rendered server-side (page.tsx), not computed independently on the
   * client — an open branch's arc extends to "now", and Date.now() called
   * separately during SSR vs. client hydration lands at two genuinely
   * different instants, which was shifting arc coordinates by a hair and
   * tripping a hydration mismatch on every load. */
  now: string;
  /** Omitted entirely for signed-out visitors — re-sync isn't offered to them (see resync() in repos/[id]/page.tsx). */
  resyncAction?: () => Promise<void>;
  initialBuckets: Bucket[];
  branches: BranchSpineDTO[];
  releases: ReleaseDTO[];
  /** For CommitsPanel, merged into this component's own card below the chart. */
  defaultBranchLabel: string;
  mainCommits: MainCommit[];
  commitBranchTabs: string[];
  moreBranches: string[];
}) {
  const dark = useIsDarkMode();
  const palette = dark ? DARK : LIGHT;

  const fullStart = useMemo(() => new Date(windowStart), [windowStart]);
  const fullEnd = useMemo(() => new Date(windowEnd), [windowEnd]);

  // From the server (see the `now` prop doc above) rather than computed
  // independently on mount — a branch that's still open only needs an
  // approximate "now" boundary for its still-in-progress span, not a
  // live-updating clock, but it does need to be the *same* boundary on
  // both the server render and the client's initial hydration.
  const nowMs = useMemo(() => new Date(now).getTime(), [now]);

  // Default view frames the actual branch/PR activity, not the repo's
  // entire linear history — a repo whose real work comes in short bursts
  // separated by long quiet stretches (typical for anything young, or
  // between releases) would otherwise bury that burst in a sea of empty
  // axis, the same problem that made branches hard to even find before the
  // visibility-threshold fix. Falls back to the old fixed-lookback window
  // for a repo with no branch/PR data at all (only direct pushes to main),
  // where there's no finer-grained client-side signal to focus on.
  const branchActivityRange = useMemo(() => {
    if (branches.length === 0) return null;
    let start = Infinity;
    let end = -Infinity;
    for (const b of branches) {
      const s = new Date(b.createdAt).getTime();
      const e = b.mergedAt ? new Date(b.mergedAt).getTime() : nowMs;
      if (s < start) start = s;
      if (e > end) end = e;
    }
    return { start, end };
  }, [branches, nowMs]);

  const [defaultStart, defaultEnd] = useMemo((): [Date, Date] => {
    if (!branchActivityRange) {
      return [
        new Date(Math.max(fullStart.getTime(), fullEnd.getTime() - DEFAULT_WINDOW_MS)),
        fullEnd,
      ];
    }
    const span = branchActivityRange.end - branchActivityRange.start;
    // Pad each side by half the activity span, so the cluster occupies
    // roughly the middle half of the window — proportional to how spread
    // out the activity actually is, not a fixed amount that's wildly wrong
    // for anything shorter (or longer) than a day.
    const pad = span / 2;
    let start = branchActivityRange.start - pad;
    let end = branchActivityRange.end + pad;
    if (end - start < MIN_DEFAULT_WINDOW_MS) {
      const mid = (start + end) / 2;
      start = mid - MIN_DEFAULT_WINDOW_MS / 2;
      end = mid + MIN_DEFAULT_WINDOW_MS / 2;
    }
    return [
      new Date(Math.max(fullStart.getTime(), start)),
      new Date(Math.min(fullEnd.getTime(), end)),
    ];
  }, [branchActivityRange, fullStart, fullEnd]);

  const [range, setRange] = useState<[Date, Date]>(() => [defaultStart, defaultEnd]);
  const [history, setHistory] = useState<Array<[Date, Date]>>([]);
  const [served, setServed] = useState<Granularity>("month");
  const [commits, setCommits] = useState<CommitRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<CommitDetail | null | "loading">(null);
  // Which detail panel is open below the graph — defaults to "main" so
  // there's always something useful showing on first load, not an empty
  // gap under the chart.
  const [panel, setPanel] = useState<PanelState>({ type: "main" });

  // Which branch CommitsPanel's own chip/dropdown has picked, independent
  // of `panel` — picking one there stays a lightweight "just show its
  // commits" view (no swap to the bigger BranchDetailPanel, unlike an arc
  // click), but should still highlight that branch's arc in the chart. See
  // the `lanes` useMemo below, which folds this into isSelected/dimAll
  // alongside `panel`.
  const [commitsPanelBranch, setCommitsPanelBranch] = useState(defaultBranchLabel);

  const [dragStart, setDragStart] = useState<number | null>(null);
  const [dragCurrent, setDragCurrent] = useState<number | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [branchQuery, setBranchQuery] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function onClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [menuOpen]);

  const cacheRef = useRef(
    new Map<string, { served: Granularity; data: Bucket[] | CommitRow[] }>()
  );
  useEffect(() => {
    cacheRef.current.set(`month:${fullStart.toISOString()}:${fullEnd.toISOString()}`, {
      served: "month",
      data: initialBuckets,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const [from, to] = range;
    const requested = granularityForRange(from, to);
    const key = `${requested}:${from.toISOString()}:${to.toISOString()}`;

    const cached = cacheRef.current.get(key);
    if (cached) {
      setServed(cached.served);
      // Aggregate bucket data (day/week/month) isn't rendered — only its
      // granularity tier drives commit-dot visibility — so it's cached for
      // the fetch layer's sake but never lifted into component state.
      if (cached.served === "commit") setCommits(cached.data as CommitRow[]);
      setError(null);
      return;
    }

    const timer = setTimeout(() => {
      setLoading(true);
      fetchTimeline(repoId, requested, from, to)
        .then(({ served: s, data }) => {
          cacheRef.current.set(key, { served: s, data });
          setServed(s);
          if (s === "commit") setCommits(data as CommitRow[]);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "failed to load"))
        .finally(() => setLoading(false));
    }, DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [range, repoId]);

  const isDefaultView = range[0].getTime() === defaultStart.getTime() && range[1].getTime() === defaultEnd.getTime();

  const t0 = range[0].getTime();
  const t1raw = range[1].getTime();
  const t1 = Math.max(t1raw, t0 + DAY_MS);
  const domainPad = (t1 - t0) * 0.02;
  const dt0 = t0 - domainPad;
  const dt1 = t1 + domainPad;
  const plotWidth = WIDTH - 2 * PAD_X;

  const xScale = (ms: number) => PAD_X + ((ms - dt0) / (dt1 - dt0)) * plotWidth;
  const xInvert = (px: number) => dt0 + ((px - PAD_X) / plotWidth) * (dt1 - dt0);

  // Branch visibility: frontend_spec.md §4 getVisibleBranches — score-ranked
  // capped default view, pixel-width threshold with hysteresis once zoomed,
  // or a plain name-match whenever the search box has something in it.
  const previousRange = history.length > 0 ? history[history.length - 1] : null;

  const { visibleBranchesRaw, hiddenBranches } = useMemo(() => {
    const span = (b: BranchSpineDTO) => {
      const start = new Date(b.createdAt).getTime();
      const end = b.mergedAt ? new Date(b.mergedAt).getTime() : nowMs;
      return { start, end };
    };

    const candidates = branches.filter((b) => {
      const { start, end } = span(b);
      return end >= dt0 && start <= dt1;
    });

    const query = branchQuery.trim().toLowerCase();
    if (query) {
      const matches = candidates.filter((b) => b.name.toLowerCase().includes(query));
      const sorted = [...matches].sort((a, b) => b.significanceScore - a.significanceScore);
      return {
        visibleBranchesRaw: sorted.slice(0, MAX_VISIBLE_BRANCHES),
        hiddenBranches: sorted.slice(MAX_VISIBLE_BRANCHES),
      };
    }

    if (isDefaultView) {
      const sorted = [...candidates].sort((a, b) => b.significanceScore - a.significanceScore);
      return {
        visibleBranchesRaw: sorted.slice(0, DEFAULT_VIEW_MAX_BRANCHES),
        hiddenBranches: sorted.slice(DEFAULT_VIEW_MAX_BRANCHES),
      };
    }

    let previouslyVisibleNames = new Set<string>();
    if (previousRange) {
      const pt0raw = previousRange[0].getTime();
      const pt1raw = Math.max(previousRange[1].getTime(), pt0raw + DAY_MS);
      const pPad = (pt1raw - pt0raw) * 0.02;
      const pdt0 = pt0raw - pPad;
      const pdt1 = pt1raw + pPad;
      const pRangeMs = pdt1 - pdt0;
      previouslyVisibleNames = new Set(
        candidates
          .filter((b) => {
            const { start, end } = span(b);
            if (end < pdt0 || start > pdt1) return false;
            const overlapStart = Math.max(start, pdt0);
            const overlapEnd = Math.min(end, pdt1);
            const widthPx = Math.max(((overlapEnd - overlapStart) / pRangeMs) * plotWidth, MIN_ARC_WIDTH_PX);
            return widthPx > SHOW_THRESHOLD_PX;
          })
          .map((b) => b.name)
      );
    }

    const rangeMs = dt1 - dt0;
    let visible = candidates.filter((b) => {
      const { start, end } = span(b);
      const overlapStart = Math.max(start, dt0);
      const overlapEnd = Math.min(end, dt1);
      const widthPx = Math.max(((overlapEnd - overlapStart) / rangeMs) * plotWidth, MIN_ARC_WIDTH_PX);
      const wasVisible = previouslyVisibleNames.has(b.name);
      return wasVisible ? widthPx > HIDE_THRESHOLD_PX : widthPx > SHOW_THRESHOLD_PX;
    });

    let hidden = candidates.filter((b) => !visible.includes(b));
    if (visible.length > MAX_VISIBLE_BRANCHES) {
      visible = [...visible].sort((a, b) => b.significanceScore - a.significanceScore);
      hidden = [...hidden, ...visible.slice(MAX_VISIBLE_BRANCHES)];
      visible = visible.slice(0, MAX_VISIBLE_BRANCHES);
    }
    return { visibleBranchesRaw: visible, hiddenBranches: hidden };
  }, [branches, dt0, dt1, plotWidth, isDefaultView, nowMs, previousRange, branchQuery]);

  // Collision-free lane packing, capped at MAX_TIERS per side: assign each
  // visible branch to the lowest-numbered row whose last-assigned branch has
  // already ended ("meeting rooms" interval scheduling) — branches that
  // overlap in time never share a row. Once all MAX_TIERS*2 rows are full,
  // anything left over overflows into the "+N" badge instead of opening a
  // new tier, so the chart's height never depends on how tangled a repo is.
  const laneGeometry = useMemo(() => {
    const items = visibleBranchesRaw.map((b) => {
      const startMs = new Date(b.createdAt).getTime();
      const endMs = b.mergedAt ? new Date(b.mergedAt).getTime() : nowMs;
      const rawStart = xScale(startMs);
      const rawEnd = xScale(endMs);
      const center = (rawStart + rawEnd) / 2;
      const halfWidth = Math.max((rawEnd - rawStart) / 2, MIN_ARC_HALF_WIDTH);
      const xStart = Math.max(PAD_X, center - halfWidth);
      let xEnd = Math.min(WIDTH - PAD_X, center + halfWidth);
      if (xEnd - xStart < 4) xEnd = xStart + 4;
      return { b, xStart, xEnd };
    });

    const maxRows = MAX_TIERS * 2;
    const order = [...items].sort((a, b) => a.xStart - b.xStart);
    const rowEndX: number[] = [];
    const rowOf = new Map<BranchSpineDTO, number>();
    const packed: typeof items = [];
    const overflow: BranchSpineDTO[] = [];
    for (const item of order) {
      let row = rowEndX.findIndex((endX) => endX + ROW_GAP_PX <= item.xStart);
      if (row === -1) {
        if (rowEndX.length < maxRows) {
          row = rowEndX.length;
          rowEndX.push(-Infinity);
        } else {
          overflow.push(item.b);
          continue;
        }
      }
      rowEndX[row] = item.xEnd;
      rowOf.set(item.b, row);
      packed.push(item);
    }

    return { items: packed, rowOf, overflow };
    // xScale is a pure function of dt0/dt1/plotWidth (already listed) — omitted
    // here since it's redefined every render and would defeat the memo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleBranchesRaw, dt0, dt1, plotWidth, nowMs]);

  const allHidden = useMemo(
    () => [...hiddenBranches, ...laneGeometry.overflow],
    [hiddenBranches, laneGeometry.overflow]
  );

  const lanes = useMemo(() => {
    return laneGeometry.items.map(({ b, xStart, xEnd }) => {
      const row = laneGeometry.rowOf.get(b) ?? 0;
      const dir = row % 2 === 0 ? -1 : 1;
      const tier = Math.floor(row / 2);
      const amplitude = amplitudeForTier(tier);
      const mainY = CHART_MAIN_Y;
      const yPlateau = mainY + dir * amplitude;
      const isOpen = !b.mergedAt;
      const path = branchArcPath(xStart, xEnd, mainY, yPlateau, 36, isOpen);
      const rise = Math.min(36, Math.max(10, (xEnd - xStart) / 3));
      const plateauStart = xStart + rise;
      const plateauEnd = Math.max(plateauStart, xEnd - rise);
      const peakX = (plateauStart + plateauEnd) / 2;
      const labelY = dir === -1 ? yPlateau - 20 : yPlateau + 14;
      // Focus-dim applies both for an arc click (panel.type "branch") and
      // for CommitsPanel's own chip/dropdown selection — the "main" panel
      // with nothing picked in either place shouldn't wash out every
      // branch lane on first load.
      const highlightedName = panel.type === "branch" ? panel.branch.name : commitsPanelBranch;
      const dimAll = panel.type === "branch" || commitsPanelBranch !== defaultBranchLabel;
      const isSelected = dimAll && highlightedName === b.name;
      const color = dimAll && !isSelected ? palette.dim : palette.branch[b.colorIndex % palette.branch.length];
      const textColor = dimAll && !isSelected ? palette.dimText : palette.branch[b.colorIndex % palette.branch.length];
      return {
        raw: b,
        color,
        textColor,
        strokeWidth: isSelected ? 3 : dimAll ? 1.5 : 2,
        path,
        isOpen,
        xStart,
        xEnd,
        yPlateau,
        peakX,
        labelY,
        dir,
        name: b.name,
        commitCount: b.commitCount,
        uniqueAuthors: b.uniqueAuthors,
      };
    });
  }, [laneGeometry, panel, palette, commitsPanelBranch, defaultBranchLabel]);

  // Cluster overflow/hidden branches into "+N" badges by their on-screen midpoint.
  const hiddenClusters = useMemo(() => {
    const BIN_PX = 90;
    const bins = new Map<number, { x: number; count: number; names: string[] }>();
    for (const b of allHidden) {
      const startMs = new Date(b.createdAt).getTime();
      const endMs = b.mergedAt ? new Date(b.mergedAt).getTime() : nowMs;
      const mid = (Math.max(startMs, dt0) + Math.min(endMs, dt1)) / 2;
      const x = xScale(mid);
      const bin = Math.round(x / BIN_PX);
      const entry = bins.get(bin) ?? { x: bin * BIN_PX, count: 0, names: [] };
      entry.count += 1;
      if (entry.names.length < 8) entry.names.push(b.name);
      bins.set(bin, entry);
    }
    return [...bins.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allHidden, dt0, dt1, nowMs]);

  const visibleReleases = useMemo(() => {
    return releases.filter((r) => {
      const ms = new Date(r.timestamp).getTime();
      return ms >= dt0 && ms <= dt1;
    });
  }, [releases, dt0, dt1]);


  function applyRange(next: [Date, Date]) {
    setHistory((h) => [...h, range]);
    setRange(next);
  }

  function zoomPreset(ms: number | null) {
    if (ms === null) {
      setHistory((h) => [...h, range]);
      setRange([fullStart, fullEnd]);
      return;
    }
    const to = fullEnd;
    const from = new Date(Math.max(fullStart.getTime(), to.getTime() - ms));
    applyRange([from, to]);
  }

  function zoomBack() {
    setHistory((h) => {
      if (h.length === 0) return h;
      const prev = h[h.length - 1];
      setRange(prev);
      return h.slice(0, -1);
    });
  }

  function applyDateRange(from: string, to: string) {
    if (!from || !to) return;
    const fromDate = new Date(from);
    const toDate = new Date(to);
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime()) || fromDate >= toDate) return;
    applyRange([fromDate, toDate]);
  }

  function onPointerDown(e: React.PointerEvent<SVGRectElement>) {
    // Without capture, drifting even slightly outside this rect mid-drag
    // (easy with a real mouse) fires pointerleave and kills the drag before
    // it clears the threshold below. Capture keeps move/up events routed
    // here regardless of where the cursor physically is.
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * WIDTH;
    setDragStart(x);
    setDragCurrent(x);
  }
  function onPointerMove(e: React.PointerEvent<SVGRectElement>) {
    if (dragStart === null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * WIDTH;
    setDragCurrent(x);
  }
  function onPointerUp(e: React.PointerEvent<SVGRectElement>) {
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (dragStart !== null && dragCurrent !== null && Math.abs(dragCurrent - dragStart) > 8) {
      const x0 = Math.min(dragStart, dragCurrent);
      const x1 = Math.max(dragStart, dragCurrent);
      const from = new Date(Math.max(fullStart.getTime(), xInvert(x0)));
      const to = new Date(Math.min(fullEnd.getTime(), xInvert(x1)));
      applyRange([from, to]);
    }
    setDragStart(null);
    setDragCurrent(null);
  }

  // Scroll-to-zoom: zooms toward whatever timestamp is under the cursor,
  // same idea as a map. Deliberately bypasses applyRange/history — this
  // fires many times a second mid-gesture, and "back" stepping through
  // dozens of wheel-tick snapshots would be useless; history is reserved
  // for discrete jumps (presets, drag-select). Range-driven data refetching
  // is already debounced (see the effect below), so this is cheap even at
  // native wheel-event rates.
  //
  // Requires Ctrl/Cmd — a plain scroll over the chart no longer hijacks the
  // page's own scroll. Previously it did (preventDefault on every wheel
  // event here, zoom-only, no way to just scroll past the chart), which is
  // exactly what made the timeline feel "janky" and branches vanish: anyone
  // scrolling the page with the cursor over the chart got an unexpected,
  // uncontrolled zoom instead. Same modifier convention as Figma/Google
  // Maps — plain scroll pans the page, Ctrl/Cmd+scroll zooms the chart.
  const WHEEL_ZOOM_STEP = 0.15;
  const MIN_RANGE_MS = DAY_MS;
  function onWheelZoom(e: React.WheelEvent<SVGRectElement>) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * WIDTH;
    const anchorMs = xInvert(x);

    const curSpan = range[1].getTime() - range[0].getTime();
    const maxSpan = fullEnd.getTime() - fullStart.getTime();
    const factor = e.deltaY < 0 ? 1 - WHEEL_ZOOM_STEP : 1 + WHEEL_ZOOM_STEP;
    const nextSpan = Math.min(Math.max(curSpan * factor, MIN_RANGE_MS), maxSpan);

    // Keep the point under the cursor fixed while the span shrinks/grows
    // around it, then clamp the window back inside the repo's real range.
    const anchorRatio = curSpan === 0 ? 0.5 : (anchorMs - range[0].getTime()) / curSpan;
    let nextStart = anchorMs - nextSpan * anchorRatio;
    let nextEnd = nextStart + nextSpan;
    if (nextStart < fullStart.getTime()) {
      nextStart = fullStart.getTime();
      nextEnd = nextStart + nextSpan;
    }
    if (nextEnd > fullEnd.getTime()) {
      nextEnd = fullEnd.getTime();
      nextStart = nextEnd - nextSpan;
    }
    nextStart = Math.max(nextStart, fullStart.getTime());

    setRange([new Date(nextStart), new Date(nextEnd)]);
  }

  async function onCommitClick(sha: string | null) {
    if (!sha) return;
    setSelected("loading");
    try {
      const res = await fetch(`/api/repos/${repoId}/commits/${sha}`);
      const detail = await res.json();
      setSelected(detail);
    } catch {
      setSelected(null);
    }
  }

  function onBranchClick(b: BranchSpineDTO) {
    // Clicking the already-selected branch falls back to "main" — there's
    // always a panel open now, never an empty state.
    setPanel((prev) => (prev.type === "branch" && prev.branch.name === b.name ? { type: "main" } : { type: "branch", branch: b }));
  }

  function onMainClick() {
    setPanel({ type: "main" });
  }

  const HEIGHT = CHART_HEIGHT;
  const MAIN_Y = CHART_MAIN_Y;

  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-10 sm:px-6 md:px-8 2xl:max-w-[1700px]">
      {/* Overflow menu: resync, branch search, date range. The stat-card row
          that used to share this space with it moved to RepoShell's tab
          nav (per-tab counts) — page-wide instead of Timeline-only. */}
      <div className="mb-4 flex items-start justify-end gap-3">
        <div className="relative" ref={menuRef}>
          <button
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="More actions"
            className="flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-border text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
          >
            &#8942;
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-[calc(100%+8px)] z-20 w-64 rounded-xl border border-border bg-surface p-3 shadow-card">
              {resyncAction && (
                <>
                  <form action={resyncAction}>
                    <button
                      type="submit"
                      className="w-full rounded-lg px-2 py-1.5 text-left text-xs text-foreground hover:bg-surface-sunken"
                    >
                      &#8635; Re-sync repo
                    </button>
                  </form>
                  <div className="my-2 border-t border-border" />
                </>
              )}
              <label className="mb-1 block text-[10px] uppercase tracking-wide text-muted">
                Search branches
              </label>
              <input
                ref={searchRef}
                value={branchQuery}
                onChange={(e) => setBranchQuery(e.target.value)}
                placeholder="branch name…"
                className="w-full rounded-lg border border-border bg-surface-sunken px-2 py-1 text-xs outline-none focus:border-accent"
              />
              <label className="mb-1 mt-3 block text-[10px] uppercase tracking-wide text-muted">
                Date range
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    setDateFrom(e.target.value);
                    applyDateRange(e.target.value, dateTo || toDateInput(fullEnd));
                  }}
                  className="w-1/2 rounded-lg border border-border bg-surface-sunken px-1.5 py-1 text-[11px] outline-none focus:border-accent"
                />
                <span className="text-[10px] text-muted">to</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    setDateTo(e.target.value);
                    applyDateRange(dateFrom || toDateInput(fullStart), e.target.value);
                  }}
                  className="w-1/2 rounded-lg border border-border bg-surface-sunken px-1.5 py-1 text-[11px] outline-none focus:border-accent"
                />
              </div>
              {branchQuery && (
                <button
                  onClick={() => setBranchQuery("")}
                  className="mt-2 text-[11px] text-accent-ink hover:underline dark:text-accent"
                >
                  clear branch search
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div
        className="flex flex-wrap items-center gap-2 rounded-t-2xl border border-border px-4 py-3 text-xs"
        style={{ backgroundColor: SURFACE }}
      >
        <span className="text-muted">Zoom:</span>
        {PRESETS.map((p) => {
          const active =
            p.label === "All"
              ? range[0].getTime() === fullStart.getTime() && range[1].getTime() === fullEnd.getTime()
              : false;
          return (
            <button
              key={p.label}
              onClick={() => zoomPreset(p.ms)}
              className={`rounded-full border px-2.5 py-1 font-mono text-[11px] ${
                active
                  ? "border-accent bg-accent/10 text-accent-ink dark:text-accent"
                  : "border-border text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
              }`}
            >
              {p.label}
            </button>
          );
        })}
        <button
          onClick={zoomBack}
          disabled={history.length === 0}
          className="rounded-full border border-border px-2.5 py-1 font-mono text-[11px] text-muted disabled:opacity-30 hover:border-accent hover:text-accent-ink dark:hover:text-accent"
        >
          &larr; back
        </button>
        <span className="ml-auto font-mono text-[11px] text-muted-faint">
          {loading && <span className="animate-pulse text-accent-ink dark:text-accent">loading&hellip;</span>}
          {error && (
            <span style={{ color: "var(--danger)" }}>
              {error}{" "}
              <button className="underline" onClick={() => setRange((r) => [...r])}>
                retry
              </button>
            </span>
          )}
        </span>
      </div>

      {/* Middle section of the toolbar/chart/commits card — no rounding or
          shadow of its own since the commits section below is now what
          closes the card out. Side-by-side (chart | commits) was tried and
          looked cluttered live — back to stacked. */}
      <div className="overflow-x-auto border border-t-0 border-border" style={{ backgroundColor: SURFACE }}>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="min-w-[720px] w-full select-none">
          {/* drag-to-zoom + scroll-to-zoom hit area — rendered first (i.e.
              underneath) so clicks on branches/commits/releases painted
              after it take priority; only genuinely empty space falls
              through to this. */}
          <rect
            x={PAD_X}
            y={16}
            width={plotWidth}
            height={HEIGHT - 56}
            fill="transparent"
            pointerEvents="all"
            className="cursor-crosshair"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onWheel={onWheelZoom}
          >
            <title>Drag to select a range · Ctrl/Cmd + scroll to zoom</title>
          </rect>

          {/* main line: single continuous thin line, clickable to open its own panel */}
          <g className="cursor-pointer" onClick={onMainClick}>
            {/* wider invisible hit area — the visible line is thin and hard to click precisely */}
            <line x1={PAD_X} y1={MAIN_Y} x2={WIDTH - PAD_X} y2={MAIN_Y} stroke="transparent" strokeWidth={16} />
            <line
              x1={PAD_X}
              y1={MAIN_Y}
              x2={WIDTH - PAD_X}
              y2={MAIN_Y}
              stroke={palette.main}
              strokeWidth={panel.type === "main" && commitsPanelBranch === defaultBranchLabel ? 2.5 : 1.75}
            />
            <text
              x={WIDTH - PAD_X + 8}
              y={MAIN_Y + 4}
              fontSize={12}
              fill={palette.main}
              fontFamily="ui-monospace, monospace"
              fontWeight={panel.type === "main" && commitsPanelBranch === defaultBranchLabel ? 700 : 400}
            >
              main
            </text>
          </g>

          {/* branch lanes */}
          {lanes.map((l, i) => {
            const pillWidth = Math.min(220, l.name.length * 11.2 + 28);
            const pillLeft = l.peakX - Math.min(110, l.name.length * 5.6 + 14);
            const pillTop = l.labelY - 12;
            const checkColor =
              l.raw.checkStatus === "success"
                ? "var(--success)"
                : l.raw.checkStatus === "failure"
                  ? "var(--danger)"
                  : l.raw.checkStatus === "pending"
                    ? "var(--info)"
                    : null;
            return (
            <g key={i} className="cursor-pointer" onClick={() => onBranchClick(l.raw)}>
              <path d={l.path} fill="none" stroke={l.color} strokeWidth={l.strokeWidth} />
              {l.isOpen ? (
                // Still open — a pulsing dot at the plateau (not the main
                // line) marks "ongoing," not a rejoin that hasn't happened.
                <circle cx={l.xEnd} cy={l.yPlateau} r={3} fill={l.color} className="animate-pulse" />
              ) : (
                // merge point marker where the branch rejoins main
                <circle cx={l.xEnd} cy={MAIN_Y} r={3} fill={l.color} />
              )}
              <rect
                x={pillLeft}
                y={pillTop}
                width={pillWidth}
                height={19}
                rx={9}
                fill={SURFACE}
                stroke={l.color}
                strokeWidth={1}
              />
              <text
                x={l.peakX}
                y={l.labelY + 2}
                fontSize={11.5}
                fill={l.textColor}
                textAnchor="middle"
                fontFamily="ui-monospace, monospace"
                fontWeight={600}
              >
                {l.name.length > 22 ? l.name.slice(0, 20) + "…" : l.name}
                <title>{`${l.name} · ${l.commitCount} commits · ${l.uniqueAuthors} authors`}</title>
              </text>
              {checkColor && (
                <circle cx={pillLeft + pillWidth} cy={pillTop} r={3.5} fill={checkColor} stroke={SURFACE} strokeWidth={1.5}>
                  <title>{`CI: ${l.raw.checkStatus}`}</title>
                </circle>
              )}
            </g>
            );
          })}

          {/* "+N" clusters for branches folded out by the visibility/tier cap */}
          {hiddenClusters.map((c, i) => (
            <g key={i} transform={`translate(${c.x}, ${TOP_MARGIN - 14})`}>
              <title>{`${c.count} more branches: ${c.names.join(", ")}${c.count > c.names.length ? "…" : ""}`}</title>
              <rect x={-17} y={-9} width={34} height={18} rx={9} fill="none" stroke={palette.dimText} strokeOpacity={0.7} />
              <text y={4} fontSize={10} fill={palette.dimText} textAnchor="middle" fontFamily="ui-monospace, monospace">
                +{c.count}
              </text>
            </g>
          ))}

          {/* release tags: small halo dot directly on the main line */}
          {visibleReleases.map((r, i) => {
            const x = xScale(new Date(r.timestamp).getTime());
            return (
              <circle key={i} cx={x} cy={MAIN_Y} r={5} fill={palette.open} stroke={SURFACE} strokeWidth={2}>
                <title>{`${r.name} · ${fmtFull(new Date(r.timestamp))}`}</title>
              </circle>
            );
          })}

          {/* commit dots, only at finest granularity tier */}
          {served === "commit" &&
            commits.map((c, i) => {
              const x = xScale(new Date(c.timestamp).getTime());
              const r = c.type === "merge" ? 6 : 3.5;
              return (
                <circle
                  key={i}
                  cx={x}
                  cy={MAIN_Y}
                  r={r}
                  fill={palette.main}
                  className="cursor-pointer"
                  onClick={() => onCommitClick(c.sha)}
                >
                  <title>{`${c.author_login ?? "unknown"}: ${c.message_summary ?? c.type} (${fmtFull(new Date(c.timestamp))})`}</title>
                </circle>
              );
            })}


          {/* drag-preview highlight, on top so it's visible over the curves */}
          {dragStart !== null && dragCurrent !== null && (
            <rect
              x={Math.min(dragStart, dragCurrent)}
              y={16}
              width={Math.abs(dragCurrent - dragStart)}
              height={HEIGHT - 56}
              fill={palette.main}
              opacity={0.12}
            />
          )}
        </svg>
      </div>

      {/* Closing section of the same card — the commits view swaps in place
          based on what's selected in the chart above, rather than being a
          second, separately-boxed panel that appears below it. Nothing
          selected: CommitsPanel (default branch + branch chips). A branch
          arc clicked: BranchDetailPanel, in the same slot. */}
      <div
        className="rounded-b-2xl border border-t-0 border-border shadow-card"
        style={{ backgroundColor: SURFACE }}
      >
        <div className="border-t border-border">
          {panel.type === "branch" ? (
            <BranchDetailPanel
              key={panel.branch.name}
              repoId={repoId}
              branch={panel.branch}
              onClose={() => setPanel({ type: "main" })}
              onOpenCommit={onCommitClick}
            />
          ) : (
            <CommitsPanel
              repoId={repoId}
              owner={owner}
              repoName={repoName}
              defaultBranchLabel={defaultBranchLabel}
              mainCommits={mainCommits}
              otherBranches={commitBranchTabs}
              moreBranches={moreBranches}
              selected={commitsPanelBranch}
              onSelect={setCommitsPanelBranch}
            />
          )}
        </div>
      </div>

      {selected && (
        <CommitPanel detail={selected === "loading" ? null : selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}


export function CommitPanel({ detail, onClose }: { detail: CommitDetail | null; onClose: () => void }) {
  return (
    <div className="fixed bottom-4 right-4 w-80 rounded-2xl border border-border bg-surface p-4 shadow-card">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs text-muted-faint">Commit detail</span>
        <button onClick={onClose} className="text-xs text-muted-faint hover:text-foreground">
          close
        </button>
      </div>
      {!detail ? (
        <p className="text-sm text-muted-faint">Loading&hellip;</p>
      ) : (
        <>
          <p className="text-sm font-medium">{detail.message.split("\n")[0]}</p>
          <p className="mt-1 text-xs text-muted">
            {detail.author.name ?? detail.author.login ?? "unknown"} &middot;{" "}
            {detail.author.date ? fmtFull(new Date(detail.author.date)) : ""}
          </p>
          <p className="mt-1 font-mono text-xs text-muted-faint">{detail.sha.slice(0, 10)}</p>
          {detail.stats && (
            <p className="mt-2 text-xs text-muted">
              <span style={{ color: "var(--success)" }}>+{detail.stats.additions}</span>{" "}
              <span style={{ color: "var(--danger)" }}>-{detail.stats.deletions}</span>
            </p>
          )}
        </>
      )}
    </div>
  );
}
