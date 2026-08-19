import Link from "next/link";
import { relativeTime } from "@/lib/format";
import { repoIconColor } from "@/lib/repo-color";

export type ContributorRow = {
  login: string;
  name: string | null;
  avatarUrl: string | null;
  commitCount: number;
  lastContribution: Date;
};

export function ContributorsPanel({ repoId, contributors }: { repoId: string; contributors: ContributorRow[] }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-5 shadow-card">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">Contributors</h2>
        <Link
          href={`/repos/${repoId}/contributors`}
          className="text-xs text-muted hover:text-accent-ink dark:hover:text-accent"
        >
          View all
        </Link>
      </div>
      {contributors.length === 0 ? (
        <p className="py-4 text-sm text-muted-faint">No contributors yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {contributors.map((c) => (
            <li key={c.login}>
              <Link
                href={`/repos/${repoId}/contributors/${encodeURIComponent(c.login)}`}
                className="flex items-center gap-3 py-2.5 hover:bg-surface-sunken"
              >
                {c.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- GitHub avatar, external host
                  <img src={c.avatarUrl} alt="" className="h-7 w-7 shrink-0 rounded-full" />
                ) : (
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white"
                    style={{ backgroundColor: repoIconColor(c.login) }}
                  >
                    {c.login.slice(0, 2).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-foreground">{c.name ?? c.login}</div>
                  <div className="truncate text-xs text-muted-faint">last active {relativeTime(c.lastContribution)}</div>
                </div>
                <span className="shrink-0 text-xs font-medium text-muted">
                  {c.commitCount} commit{c.commitCount === 1 ? "" : "s"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
