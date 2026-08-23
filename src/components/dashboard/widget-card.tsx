import type { ReactNode } from "react";

/**
 * Shared shell every dashboard widget renders inside — its own card,
 * independent of neighbors, so hiding one never leaves an odd
 * border/divider artifact behind. `icon`/`color` give each widget its own
 * identity color via a soft circular badge (first piece of the visual
 * redesign direction — see the Visual Redesign Direction doc — applied
 * here using Branchlume's existing palette tokens, not new colors).
 */
export function WidgetCard({
  title,
  icon,
  color,
  action,
  children,
}: {
  title: string;
  icon: ReactNode;
  /** A CSS color value, typically `var(--branch-blue)` etc. — used for both the icon and its soft circular background. */
  color: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    // Tightened from p-5/sm:p-6 and an 8x8 badge. A dashboard is scanned, not
    // read: the chrome around each widget was costing more vertical space than
    // several widgets' actual contents, which pushed everything that mattered
    // below the fold.
    <section className="rounded-xl border border-border bg-surface p-4 shadow-card">
      <div className="flex items-center justify-between gap-3 pb-2.5">
        <div className="flex items-center gap-2">
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg [&>svg]:h-3.5 [&>svg]:w-3.5"
            style={{ backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)`, color }}
          >
            {icon}
          </span>
          <span className="text-[13px] font-semibold text-foreground">{title}</span>
        </div>
        {action}
      </div>
      {/* A hard ceiling as well as the row caps upstream. Data caps are the
          real fix, but a widget whose content grows unexpectedly should degrade
          to a scroll inside its own card rather than stretching the grid row
          and every short widget sitting beside it. */}
      <div className="max-h-[19rem] overflow-y-auto">{children}</div>
    </section>
  );
}
