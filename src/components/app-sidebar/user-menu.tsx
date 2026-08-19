"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export function UserMenu({
  name,
  email,
  image,
  signOutAction,
  collapsed = false,
}: {
  name: string | null | undefined;
  email: string | null | undefined;
  image: string | null | undefined;
  signOutAction: () => Promise<void>;
  /** Icon-only, no name/chevron — for the sidebar's collapsed rail. */
  collapsed?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const label = name ?? email ?? "Account";
  const initials = label.slice(0, 2).toUpperCase();

  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      {open && (
        <div className="absolute bottom-full left-0 z-20 mb-2 w-max min-w-[180px] rounded-xl border border-border bg-surface p-1.5 shadow-card">
          <Link
            href="/manage-repos"
            onClick={() => setOpen(false)}
            className="block rounded-lg px-3 py-2 text-sm text-foreground hover:bg-surface-sunken"
          >
            Manage repos
          </Link>
          <Link
            href="/settings"
            onClick={() => setOpen(false)}
            className="block rounded-lg px-3 py-2 text-sm text-foreground hover:bg-surface-sunken"
          >
            Settings
          </Link>
          <form action={signOutAction}>
            <button
              type="submit"
              className="w-full rounded-lg px-3 py-2 text-left text-sm text-foreground hover:bg-surface-sunken"
            >
              Sign out
            </button>
          </form>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={collapsed ? label : undefined}
        className={`flex items-center gap-2.5 rounded-xl py-2 text-left hover:bg-surface-sunken ${collapsed ? "w-full justify-center px-0" : "w-full px-2"}`}
      >
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element -- GitHub avatar, external host
          <img src={image} alt="" className="h-8 w-8 shrink-0 rounded-full" />
        ) : (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-white">
            {initials}
          </span>
        )}
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{label}</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-muted-faint">
              <path d="M8 9l4-4 4 4M8 15l4 4 4-4" />
            </svg>
          </>
        )}
      </button>
    </div>
  );
}
