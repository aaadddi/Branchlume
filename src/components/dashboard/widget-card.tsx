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
    <section className="rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6">
      <div className="flex items-center justify-between gap-3 pb-3">
        <div className="flex items-center gap-2.5">
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]"
            style={{ backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)`, color }}
          >
            {icon}
          </span>
          <span className="text-sm font-semibold text-foreground">{title}</span>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
