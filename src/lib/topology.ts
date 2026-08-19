/**
 * Shared curve math for rendering a branch as a diverge/plateau/(re)join arc
 * off a horizontal main line. Used by the full timeline chart
 * (timeline-client.tsx) and by BranchThumbnail (a label-free, icon-sized
 * version of the same shape used on repo cards) so both draw branches the
 * same way.
 *
 * `open` (still-unmerged branch) skips the final descent back to `mainY` —
 * the lane stays at the plateau height and simply stops at `xEnd` (which
 * callers set to "now" for an open branch). Curving back down to the main
 * line would visually claim the branch rejoined it, which hasn't happened.
 */
export function branchArcPath(
  xStart: number,
  xEnd: number,
  mainY: number,
  yPlateau: number,
  riseCap = 36,
  open = false
): string {
  const rise = Math.min(riseCap, Math.max(riseCap * 0.28, (xEnd - xStart) / 3));
  const plateauStart = xStart + rise;
  const plateauEnd = Math.max(plateauStart, xEnd - rise);
  const diverge = `M ${xStart} ${mainY} C ${(xStart + plateauStart) / 2} ${mainY}, ${(xStart + plateauStart) / 2} ${yPlateau}, ${plateauStart} ${yPlateau}`;
  if (open) return `${diverge} L ${xEnd} ${yPlateau}`;
  return `${diverge} L ${plateauEnd} ${yPlateau} C ${(plateauEnd + xEnd) / 2} ${yPlateau}, ${(plateauEnd + xEnd) / 2} ${mainY}, ${xEnd} ${mainY}`;
}
