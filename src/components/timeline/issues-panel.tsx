import Link from "next/link";
import { relativeTime } from "@/lib/format";

export type IssueRow = {
  number: number;
  title: string;
  authorLogin: string | null;
  labels: string[];
  commentCount: number;
  updatedAt: Date;
};

export function IssuesPanel({
  repoId,
  owner,
  repoName,
  issues,
}: {
  repoId: string;
  owner: string;
  repoName: string;
  issues: IssueRow[];
}) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-5 shadow-card">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">Open issues</h2>
        <Link
          href={`/repos/${repoId}/issues`}
          className="text-xs text-muted hover:text-accent-ink dark:hover:text-accent"
        >
          View all
        </Link>
      </div>
      {issues.length === 0 ? (
        <p className="py-4 text-sm text-muted-faint">No open issues.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {issues.map((issue) => (
            <li key={issue.number}>
              <a
                href={`https://github.com/${owner}/${repoName}/issues/${issue.number}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex flex-col gap-0.5 py-2.5 hover:bg-surface-sunken"
              >
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm text-foreground">{issue.title}</span>
                  <span className="shrink-0 font-mono text-xs text-muted-faint">#{issue.number}</span>
                </div>
                <div className="text-xs text-muted-faint">
                  {issue.authorLogin ?? "unknown"} &middot; updated {relativeTime(issue.updatedAt)}
                  {issue.commentCount > 0 && ` · ${issue.commentCount} comment${issue.commentCount === 1 ? "" : "s"}`}
                </div>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
