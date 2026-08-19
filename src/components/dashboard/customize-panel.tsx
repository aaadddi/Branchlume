"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { WIDGET_CATALOG, SINGLETON_WIDGET_TYPES, type SingletonWidgetType } from "@/lib/dashboard-widgets";

/**
 * v1 customization is show/hide only — no reordering, no drag-and-drop
 * (see the Dashboard Widgets Planning doc). Each checkbox calls the server
 * action directly (not via a <form>) since it's a plain (type, enabled)
 * RPC, not form data — then refreshes so the toggled widget actually
 * appears/disappears below instead of just flipping a checkbox.
 */
export function DashboardCustomizePanel({
  enabled,
  toggleAction,
}: {
  enabled: Record<SingletonWidgetType, boolean>;
  toggleAction: (type: SingletonWidgetType, enabled: boolean) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function handleToggle(type: SingletonWidgetType, next: boolean) {
    startTransition(async () => {
      await toggleAction(type, next);
      router.refresh();
    });
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
        </svg>
        Customize
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full z-20 mt-2 w-64 rounded-xl border border-border bg-surface p-3 shadow-card">
            <p className="mb-1 px-1 text-xs font-semibold uppercase tracking-widest text-muted-faint">Widgets</p>
            {SINGLETON_WIDGET_TYPES.map((type) => (
              <label
                key={type}
                className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-surface-sunken"
              >
                <span className="text-sm text-foreground">{WIDGET_CATALOG[type].label}</span>
                <input
                  type="checkbox"
                  checked={enabled[type]}
                  disabled={pending}
                  onChange={(e) => handleToggle(type, e.target.checked)}
                  className="h-4 w-4 accent-accent disabled:opacity-50"
                />
              </label>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
