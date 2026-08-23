import Link from "next/link";
import { relativeTime } from "@/lib/format";
import { repoIconColor } from "@/lib/repo-color";
import { WidgetCard } from "@/components/dashboard/widget-card";

const EVENT_VERB: Record<string, string> = {
  commit: "pushed a commit to",
  merge: "merged into",
  branch_created: "opened a branch on",
  pr_merged: "merged a pull request on",
  release_tag: "tagged a release on",
};

export type ActivityEvent = {
  id: string;
  type: string;
  authorLogin: string | null;
  authorName: string | null;
  messageSummary: string | null;
  timestamp: Date;
  repoId: string;
  owner: string;
  name: string;
};

export function ActivityWidget({ events }: { events: ActivityEvent[] }) {
  return (
    <WidgetCard
      title="Activity"
      color="var(--branch-teal)"
      icon={
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
        </svg>
      }
    >
      {events.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">Nothing synced yet.</p>
      ) : (
        events.map((e) => (
          <div key={e.id} className="flex items-start gap-2.5 border-t border-border py-1.5 text-xs first:border-t-0">
            <span
              className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: repoIconColor(`${e.owner}/${e.name}`) }}
            />
            <div className="min-w-0 flex-1">
              {/* One line, truncated. Unbounded, this sentence wrapped on
                  almost every row and doubled the widget's height. */}
              <span className="block truncate text-foreground">
                {e.authorName ?? e.authorLogin ?? "Someone"} {EVENT_VERB[e.type] ?? "updated"}{" "}
                <Link href={`/repos/${e.repoId}`} className="font-medium hover:underline">
                  {e.owner}/{e.name}
                </Link>
              </span>
              {e.messageSummary && <p className="truncate text-[11px] text-muted-faint">{e.messageSummary}</p>}
            </div>
            <span className="shrink-0 whitespace-nowrap text-[11px] text-muted-faint">{relativeTime(e.timestamp)}</span>
          </div>
        ))
      )}
    </WidgetCard>
  );
}
