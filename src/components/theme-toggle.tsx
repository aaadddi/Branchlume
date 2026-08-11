"use client";

import { setTheme, useIsDarkMode } from "@/lib/theme";

export function ThemeToggle() {
  const dark = useIsDarkMode();

  return (
    <button
      onClick={() => setTheme(!dark)}
      aria-label="Toggle theme"
      className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-sunken text-sm text-muted hover:text-foreground"
    >
      {dark ? "☀︎" : "☾"}
    </button>
  );
}
