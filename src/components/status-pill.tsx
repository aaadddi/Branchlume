export type SyncStatus = "synced" | "syncing" | "pending";

const CONFIG: Record<SyncStatus, { label: string; color: string; pulse?: boolean }> = {
  synced: { label: "Synced", color: "var(--success)" },
  syncing: { label: "Syncing", color: "var(--branch-blue)", pulse: true },
  pending: { label: "Pending", color: "var(--muted-faint)" },
};

export function StatusPill({ status }: { status: SyncStatus | null }) {
  if (!status) return null;
  const c = CONFIG[status];
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium"
      style={{ backgroundColor: `color-mix(in srgb, ${c.color} 15%, transparent)`, color: c.color }}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${c.pulse ? "animate-pulse" : ""}`} style={{ backgroundColor: c.color }} />
      {c.label}
    </span>
  );
}
