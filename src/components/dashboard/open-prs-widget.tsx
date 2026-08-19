import Link from "next/link";
import { relativeTime } from "@/lib/format";
import { repoIconColor } from "@/lib/repo-color";
import { CheckBadge, ReviewBadge } from "@/components/pr-badges";
import { WidgetCard } from "@/components/dashboard/widget-card";

export type OpenPR = {
  repoId: string;
  owner: string;
  name: string;
  number: number;
  title: string;
  isDraft: boolean;
  authorLogin: string | null;
  updatedAt: Date;
  checkStatus: "success" | "failure" | "pending" | null;
  reviewDecision: string | null;
};

export function OpenPRsWidget({ prs }: { prs: OpenPR[] }) {
  return (
    <WidgetCard
      title="Open pull requests"
      color="var(--branch-violet)"
      icon={
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="6" cy="6" r="2.5" />
          <circle cx="18" cy="18" r="2.5" />
          <path d="M13 6h2.5A2.5 2.5 0 0 1 18 8.5V15.5" />
          <path d="M11 18H8.5A2.5 2.5 0 0 1 6 15.5V8.5" />
        </svg>
      }
    >
      {prs.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">Nothing open right now.</p>
      ) : (
        prs.map((pr) => (
          <Link
            key={`${pr.repoId}-${pr.number}`}
            href={`/repos/${pr.repoId}`}
            className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0 hover:bg-surface-sunken"
          >
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white"
              style={{ backgroundColor: repoIconColor(`${pr.owner}/${pr.name}`) }}
            >
              {pr.name.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-foreground">
                {pr.title}
                {pr.isDraft && (
                  <span className="ml-1.5 rounded-full bg-surface-sunken px-1.5 py-0.5 text-[10px] font-medium text-muted-faint">
                    Draft
                  </span>
                )}
              </div>
              <div className="truncate text-xs text-muted-faint">
                {pr.owner}/{pr.name} #{pr.number} · {pr.authorLogin ?? "unknown"} · updated {relativeTime(pr.updatedAt)}
              </div>
            </div>
            <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
              <CheckBadge status={pr.checkStatus} />
              <ReviewBadge decision={pr.reviewDecision} />
            </div>
          </Link>
        ))
      )}
    </WidgetCard>
  );
}
