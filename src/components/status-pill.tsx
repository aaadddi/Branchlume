export type SyncStatus = "synced" | "syncing" | "pending" | "failed";

// "syncing" reaches for --info rather than the branch-visualization blue —
// this is a system status, kept out of the Git-graph palette on purpose
// (see Branchlume_Design_Language.docx §3 vs §4).
const CONFIG: Record<SyncStatus, { label: string; color: string; soft: string; pulse?: boolean }> = {
  synced: { label: "Synced", color: "var(--success)", soft: "var(--success-soft)" },
  syncing: { label: "Syncing", color: "var(--info)", soft: "var(--info-soft)", pulse: true },
  pending: { label: "Pending", color: "var(--muted-faint)", soft: "var(--surface-sunken)" },
  failed: { label: "Failed", color: "var(--danger)", soft: "var(--danger-soft)" },
};

export function StatusPill({ status, title }: { status: SyncStatus | null; title?: string }) {
  if (!status) return null;
  const c = CONFIG[status];
  return (
    <span
      title={title}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={{ backgroundColor: c.soft, color: c.color }}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${c.pulse ? "animate-pulse" : ""}`} style={{ backgroundColor: c.color }} />
      {c.label}
    </span>
  );
}
