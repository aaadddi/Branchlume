import Link from "next/link";

/** Sidebar entry point into the full-page repo picker at /sync. */
export function SyncRepoTrigger({ trigger = "icon" }: { trigger?: "icon" | "button" }) {
  if (trigger === "button") {
    return (
      <Link
        href="/sync"
        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-ink"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <path d="M12 5v14M5 12h14" />
        </svg>
        Sync repository
      </Link>
    );
  }

  return (
    <Link
      href="/sync"
      aria-label="Sync a repo"
      title="Sync a repo"
      className="mx-auto flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-white hover:bg-accent-ink"
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </Link>
  );
}
