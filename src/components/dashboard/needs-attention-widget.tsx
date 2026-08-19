import Link from "next/link";
import { WidgetCard } from "@/components/dashboard/widget-card";

export type AttentionPR = {
  repoId: string;
  owner: string;
  name: string;
  number: number;
  title: string;
  reason: { label: string; color: string; soft: string };
};

export function NeedsAttentionWidget({ prs }: { prs: AttentionPR[] }) {
  return (
    <WidgetCard
      title="Needs attention"
      color="var(--danger)"
      icon={
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          <path d="M12 9v4M12 17h.01" />
        </svg>
      }
    >
      {prs.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">Everything&rsquo;s active &mdash; nice.</p>
      ) : (
        prs.map((pr) => (
          <Link
            key={`${pr.repoId}-${pr.number}`}
            href={`/repos/${pr.repoId}`}
            className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0 hover:bg-surface-sunken"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-foreground">{pr.title}</div>
              <div className="truncate text-xs text-muted-faint">
                {pr.owner}/{pr.name} #{pr.number}
              </div>
            </div>
            <span
              className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{ backgroundColor: pr.reason.soft, color: pr.reason.color }}
            >
              {pr.reason.label}
            </span>
          </Link>
        ))
      )}
    </WidgetCard>
  );
}
