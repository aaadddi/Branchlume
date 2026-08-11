/**
 * Shared curve math for rendering a branch as a diverge/plateau/rejoin arc
 * off a horizontal main line. Used by the full timeline chart
 * (timeline-client.tsx) and by BranchThumbnail (a label-free, icon-sized
 * version of the same shape used on repo cards) so both draw branches the
 * same way.
 */
export function branchArcPath(
  xStart: number,
  xEnd: number,
  mainY: number,
  yPlateau: number,
  riseCap = 36
): string {
  const rise = Math.min(riseCap, Math.max(riseCap * 0.28, (xEnd - xStart) / 3));
  const plateauStart = xStart + rise;
  const plateauEnd = Math.max(plateauStart, xEnd - rise);
  return `M ${xStart} ${mainY} C ${(xStart + plateauStart) / 2} ${mainY}, ${(xStart + plateauStart) / 2} ${yPlateau}, ${plateauStart} ${yPlateau} L ${plateauEnd} ${yPlateau} C ${(plateauEnd + xEnd) / 2} ${yPlateau}, ${(plateauEnd + xEnd) / 2} ${mainY}, ${xEnd} ${mainY}`;
}
