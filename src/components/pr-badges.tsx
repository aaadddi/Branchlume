type Badge = { label: string; color: string; soft: string };

export function CheckBadge({ status }: { status: "success" | "failure" | "pending" | null }) {
  if (!status) return null;
  const cfg: Record<typeof status, Badge> = {
    success: { label: "Checks passing", color: "var(--success)", soft: "var(--success-soft)" },
    failure: { label: "Checks failing", color: "var(--danger)", soft: "var(--danger-soft)" },
    pending: { label: "Checks running", color: "var(--info)", soft: "var(--info-soft)" },
  };
  const c = cfg[status];
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={{ backgroundColor: c.soft, color: c.color }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: c.color }} />
      {c.label}
    </span>
  );
}

export function ReviewBadge({ decision }: { decision: string | null }) {
  if (decision !== "APPROVED" && decision !== "CHANGES_REQUESTED") return null;
  const c: Badge =
    decision === "APPROVED"
      ? { label: "Approved", color: "var(--success)", soft: "var(--success-soft)" }
      : { label: "Changes requested", color: "var(--danger)", soft: "var(--danger-soft)" };
  return (
    <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ backgroundColor: c.soft, color: c.color }}>
      {c.label}
    </span>
  );
}
