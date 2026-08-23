/**
 * One line standing in for every widget that has nothing to say.
 *
 * A dashboard is a glance surface. Six cards each saying "nothing to check"
 * push the things that DO need attention below the fold, which inverts the
 * whole point — the quiet widgets end up costing the most screen space
 * precisely because they are quiet.
 *
 * "Nothing happening" is still information, so it is not hidden outright.
 * It is compressed to the size that information deserves: a single row.
 */
export function QuietStrip({ items }: { items: Array<{ label: string; note: string }> }) {
  if (items.length === 0) return null;

  return (
    <section
      className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-border bg-surface px-3.5 py-2.5"
      aria-label="Areas with nothing to report"
    >
      <span className="flex items-center gap-1.5 text-xs font-medium" style={{ color: "var(--success)" }}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
          <path d="M4 12.5l5 5L20 6.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        All clear
      </span>
      <span className="text-muted-faint">&middot;</span>
      {items.map((item, i) => (
        <span key={item.label} className="flex items-center gap-2">
          {i > 0 && <span className="text-muted-faint">&middot;</span>}
          {/* The note is the tooltip, not a second line: the label alone says
              which area is quiet, and anyone wanting the exact wording can
              hover rather than read six of them stacked. */}
          <span className="text-xs text-muted" title={item.note}>
            {item.label}
          </span>
        </span>
      ))}
    </section>
  );
}
