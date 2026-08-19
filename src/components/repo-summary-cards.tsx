import Link from "next/link";
import type { ReactNode } from "react";
import { relativeTime } from "@/lib/format";
import { repoIconColor } from "@/lib/repo-color";

type EventSummary = { timestamp: Date; messageSummary: string | null };
type Avatar = { login: string; avatarUrl: string | null };

/**
 * One card per tab (Timeline/Issues/Changelog/Contributors) — a page-wide
 * summary + shortcut, replacing the old Commits/Branches/Contributors
 * bare-number row that only ever showed on the Timeline tab and didn't
 * actually say anything a user could act on. Branch count dropped
 * entirely (already visible as branch lanes in the chart itself, and as
 * the thumbnail in the header); the other three trade "how many" alone
 * for "how many, and what's most recent."
 */
export function RepoSummaryCards({
  repoId,
  commits,
  openIssueCount,
  changelog,
  contributors,
}: {
  repoId: string;
  commits: { count: number; last: EventSummary | null };
  openIssueCount: number;
  changelog: { latest: EventSummary | null; releaseCount: number };
  contributors: { count: number; avatars: Avatar[] };
}) {
  return (
    <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Card
        href={`/repos/${repoId}`}
        color="var(--branch-blue)"
        icon={<CommitIcon />}
        label="Commits"
        value={commits.count}
      >
        {commits.last ? (
          <span className="truncate">
            Last {relativeTime(commits.last.timestamp)}
            {commits.last.messageSummary ? ` · ${commits.last.messageSummary}` : ""}
          </span>
        ) : (
          "No commits yet"
        )}
      </Card>

      <Card
        href={`/repos/${repoId}/issues`}
        color="var(--branch-gold)"
        icon={<IssueIcon />}
        label="Open issues"
        value={openIssueCount}
      >
        {openIssueCount === 0 ? "Nothing open" : "Needs a look"}
      </Card>

      <Card
        href={`/repos/${repoId}/changelog`}
        color="var(--branch-teal)"
        icon={<TagIcon />}
        label="Changelog"
        value={changelog.releaseCount}
      >
        {changelog.latest ? (
          <span className="truncate">
            {changelog.latest.messageSummary ?? "release"} · {relativeTime(changelog.latest.timestamp)}
          </span>
        ) : (
          "No releases yet"
        )}
      </Card>

      <Card
        href={`/repos/${repoId}/contributors`}
        color="var(--branch-violet)"
        icon={<PeopleIcon />}
        label="Contributors"
        value={contributors.count}
      >
        {contributors.avatars.length > 0 && (
          <div className="mt-1.5 flex items-center -space-x-2">
            {contributors.avatars.map((a) =>
              a.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- GitHub avatar, external host
                <img
                  key={a.login}
                  src={a.avatarUrl}
                  alt=""
                  className="h-6 w-6 rounded-full border-2 border-surface"
                />
              ) : (
                <span
                  key={a.login}
                  className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-surface text-[9px] font-semibold text-white"
                  style={{ backgroundColor: repoIconColor(a.login) }}
                >
                  {a.login.slice(0, 2).toUpperCase()}
                </span>
              )
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

function Card({
  href,
  color,
  icon,
  label,
  value,
  children,
}: {
  href: string;
  color: string;
  icon: ReactNode;
  label: string;
  value: number;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="flex flex-col items-start rounded-2xl border border-border bg-surface px-4 py-3 text-left shadow-card hover:border-accent"
    >
      <span
        className="mb-1.5 flex h-6 w-6 items-center justify-center rounded-md"
        style={{ backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)`, color }}
      >
        {icon}
      </span>
      <span className="text-[10px] uppercase tracking-wide text-muted">{label}</span>
      <span className="mt-1 font-mono text-xl font-semibold tabular-nums">{value.toLocaleString()}</span>
      <div className="mt-1 min-h-[16px] w-full truncate text-[11px] text-muted-faint">{children}</div>
    </Link>
  );
}

function CommitIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="3" />
      <path d="M3 12h6M15 12h6" />
    </svg>
  );
}

function IssueIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
    </svg>
  );
}

function TagIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M20.59 13.41 12 22l-9-9V4h9l8.59 8.59a2 2 0 0 1 0 2.82Z" />
      <circle cx="7.5" cy="7.5" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

function PeopleIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}
