import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getSyncedReposForUser } from "@/lib/repos";
import { daysAgo, relativeTime } from "@/lib/format";
import { computeTrend, type DailyPoint } from "@/lib/trend";
import { repoIconColor } from "@/lib/repo-color";
import { StatusPill, type SyncStatus } from "@/components/status-pill";
import { CheckBadge, ReviewBadge } from "@/components/pr-badges";
import { Sparkline } from "@/components/sparkline";

const TREND_DAYS = 14;
const STALE_DAYS = 14;
const ACTIVITY_LIMIT = 6;

const EVENT_VERB: Record<string, string> = {
  commit: "pushed a commit to",
  merge: "merged into",
  branch_created: "opened a branch on",
  pr_merged: "merged a pull request on",
  release_tag: "tagged a release on",
};

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export default async function Dashboard() {
  const session = await auth();
  if (!session?.user) redirect("/");

  // Archived repos live on the Manage Repos page and the sidebar's
  // "Archived" section, not here — excluded before repoIds so every
  // downstream stat (branches, PRs, activity feed) ignores them too.
  const repos = (await getSyncedReposForUser(session.user.id)).filter((r) => !r.archivedAt);
  const repoIds = repos.map((r) => r.repoId);
  const firstName = (session.user.name ?? session.user.email ?? "there").split(" ")[0];
  const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  if (repoIds.length === 0) {
    return (
      <div className="p-6 sm:p-10">
        <Header firstName={firstName} today={today} />
        <div className="mt-6 flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface py-20 text-center">
          <p className="text-sm font-medium text-foreground">No repositories yet</p>
          <p className="mt-1 max-w-xs text-sm text-muted-faint">
            Connect a GitHub repository to start exploring your branches, commits and repository history.
          </p>
        </div>
      </div>
    );
  }

  const [openBranches, branchCounts, commitCounts, lastEvents, dailyAggregates, recentEvents, authors, openPRs] =
    await Promise.all([
      prisma.branch.findMany({ where: { repoId: { in: repoIds } }, select: { mergedAt: true } }),
      prisma.branch.groupBy({ by: ["repoId"], where: { repoId: { in: repoIds } }, _count: { _all: true } }),
      prisma.event.groupBy({
        by: ["repoId"],
        where: { repoId: { in: repoIds }, type: { in: ["commit", "merge"] } },
        _count: { _all: true },
      }),
      Promise.all(
        repoIds.map((id) =>
          prisma.event.findFirst({
            where: { repoId: id, type: { in: ["commit", "merge"] } },
            orderBy: { timestamp: "desc" },
            select: { timestamp: true },
          })
        )
      ),
      prisma.aggregate.findMany({
        where: { repoId: { in: repoIds }, granularity: "day", bucketStart: { gte: daysAgo(TREND_DAYS) } },
        orderBy: { bucketStart: "asc" },
        select: { bucketStart: true, commitCount: true },
      }),
      prisma.event.findMany({
        where: { repoId: { in: repoIds }, type: { in: ["commit", "merge", "pr_merged", "release_tag"] } },
        orderBy: { timestamp: "desc" },
        take: ACTIVITY_LIMIT,
        select: {
          id: true,
          type: true,
          authorLogin: true,
          authorName: true,
          messageSummary: true,
          timestamp: true,
          repo: { select: { id: true, owner: true, name: true } },
        },
      }),
      prisma.author.findMany({ where: { repoId: { in: repoIds } }, select: { login: true, email: true } }),
      prisma.pullRequest.findMany({
        where: { repoId: { in: repoIds }, state: "open" },
        orderBy: { updatedAt: "desc" },
        select: {
          number: true,
          title: true,
          authorLogin: true,
          isDraft: true,
          updatedAt: true,
          reviewDecision: true,
          checkStatus: true,
          repo: { select: { id: true, owner: true, name: true } },
        },
      }),
    ]);

  const branchCountByRepo = new Map(branchCounts.map((b) => [b.repoId, b._count._all]));
  const commitCountByRepo = new Map(commitCounts.map((c) => [c.repoId, c._count._all]));
  const totalOpenBranches = openBranches.filter((b) => !b.mergedAt).length;
  const totalContributors = new Set(authors.map((a) => a.login ?? a.email ?? "unknown")).size;

  const repoSummaries = repos
    .map((r, i) => ({
      ...r,
      lastActivity: lastEvents[i]?.timestamp ?? null,
      branchCount: branchCountByRepo.get(r.repoId) ?? 0,
      commitCount: commitCountByRepo.get(r.repoId) ?? 0,
    }))
    .sort((a, b) => (b.lastActivity?.getTime() ?? 0) - (a.lastActivity?.getTime() ?? 0));

  const dailyByDate = new Map<string, number>();
  for (const a of dailyAggregates) {
    const key = a.bucketStart.toISOString().slice(0, 10);
    dailyByDate.set(key, (dailyByDate.get(key) ?? 0) + a.commitCount);
  }
  const trendPoints: DailyPoint[] = [...dailyByDate.entries()]
    .map(([bucketStart, value]) => ({ bucketStart, value }))
    .sort((a, b) => (a.bucketStart < b.bucketStart ? -1 : 1));
  const commitsThisWeek = trendPoints
    .filter((p) => new Date(p.bucketStart).getTime() >= daysAgo(7).getTime())
    .reduce((sum, p) => sum + p.value, 0);
  const trend = computeTrend(trendPoints);

  const attentionReasons = new Map(openPRs.map((pr) => [pr, prAttentionReason(pr)]));
  const needsAttentionPRs = openPRs.filter((pr) => attentionReasons.get(pr) !== null);

  return (
    <div className="p-6 sm:p-10">
      <Header firstName={firstName} today={today} />

      <div className="mt-6 rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6">
        <Section title="Repositories" first>
          {repoSummaries.map((r) => (
            <Link
              key={r.repoId}
              href={`/repos/${r.repoId}`}
              className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0 hover:bg-surface-sunken"
            >
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white"
                style={{ backgroundColor: repoIconColor(`${r.owner}/${r.name}`) }}
              >
                {r.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-foreground">
                  {r.owner}/{r.name}
                </div>
                <div className="truncate text-xs text-muted-faint">
                  {r.branchCount} branches · {r.commitCount} commits ·{" "}
                  {r.lastActivity ? `active ${relativeTime(r.lastActivity)}` : "no activity yet"}
                </div>
              </div>
              <StatusPill status={r.status as SyncStatus} />
            </Link>
          ))}
        </Section>

        <Section title="Needs attention">
          {needsAttentionPRs.length === 0 ? (
            <p className="py-2 text-sm text-muted-faint">Everything&rsquo;s active &mdash; nice.</p>
          ) : (
            needsAttentionPRs.map((pr) => (
              <Link
                key={`${pr.repo.id}-${pr.number}`}
                href={`/repos/${pr.repo.id}`}
                className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0 hover:bg-surface-sunken"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-foreground">{pr.title}</div>
                  <div className="truncate text-xs text-muted-faint">
                    {pr.repo.owner}/{pr.repo.name} #{pr.number}
                  </div>
                </div>
                {(() => {
                  const reason = attentionReasons.get(pr)!;
                  return (
                    <span
                      className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
                      style={{ backgroundColor: reason.soft, color: reason.color }}
                    >
                      {reason.label}
                    </span>
                  );
                })()}
              </Link>
            ))
          )}
        </Section>

        <Section title="Open pull requests">
          {openPRs.length === 0 ? (
            <p className="py-2 text-sm text-muted-faint">Nothing open right now.</p>
          ) : (
            openPRs.map((pr) => (
              <Link
                key={`${pr.repo.id}-${pr.number}`}
                href={`/repos/${pr.repo.id}`}
                className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0 hover:bg-surface-sunken"
              >
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white"
                  style={{ backgroundColor: repoIconColor(`${pr.repo.owner}/${pr.repo.name}`) }}
                >
                  {pr.repo.name.slice(0, 1).toUpperCase()}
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
                    {pr.repo.owner}/{pr.repo.name} #{pr.number} · {pr.authorLogin ?? "unknown"} · updated{" "}
                    {relativeTime(pr.updatedAt)}
                  </div>
                </div>
                <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
                  <CheckBadge status={pr.checkStatus} />
                  <ReviewBadge decision={pr.reviewDecision} />
                </div>
              </Link>
            ))
          )}
        </Section>

        <Section title="Activity">
          {recentEvents.length === 0 ? (
            <p className="py-2 text-sm text-muted-faint">Nothing synced yet.</p>
          ) : (
            recentEvents.map((e) => (
              <div key={e.id} className="flex items-start gap-2.5 border-t border-border py-2 text-sm first:border-t-0">
                <span
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: repoIconColor(`${e.repo.owner}/${e.repo.name}`) }}
                />
                <div className="min-w-0 flex-1">
                  <span className="text-foreground">
                    {e.authorName ?? e.authorLogin ?? "Someone"} {EVENT_VERB[e.type] ?? "updated"}{" "}
                    <Link href={`/repos/${e.repo.id}`} className="font-medium hover:underline">
                      {e.repo.owner}/{e.repo.name}
                    </Link>
                  </span>
                  {e.messageSummary && <p className="truncate text-xs text-muted-faint">{e.messageSummary}</p>}
                </div>
                <span className="shrink-0 whitespace-nowrap text-xs text-muted-faint">{relativeTime(e.timestamp)}</span>
              </div>
            ))
          )}
        </Section>

        <Section title="Repository overview">
          <div className="flex flex-col gap-4 py-1 sm:flex-row sm:items-center">
            <div className="flex gap-2 sm:flex-1">
              <Stat label="Repos" value={repos.length} />
              <Stat label="Branches" value={totalOpenBranches} />
              <Stat label="Contributors" value={totalContributors} />
            </div>
            <div className="sm:w-56">
              <div className="flex items-baseline gap-1.5">
                <span className="text-2xl font-semibold text-foreground">{commitsThisWeek}</span>
                <span className="text-xs text-muted-faint">commits this week</span>
                {trend.label !== "—" && (
                  <span className="text-xs" style={{ color: trend.up ? "var(--success)" : "var(--danger)" }}>
                    {trend.label}
                  </span>
                )}
              </div>
              <Sparkline id="dashboard-week" points={trendPoints} className="mt-1 w-full" />
            </div>
          </div>
        </Section>
      </div>
    </div>
  );
}

type AttentionablePR = {
  isDraft: boolean;
  updatedAt: Date;
  checkStatus: "success" | "failure" | "pending" | null;
  reviewDecision: string | null;
};

type Badge = { label: string; color: string; soft: string };

/** Priority order: failing CI beats an unaddressed review beats plain staleness. Drafts never need attention. */
function prAttentionReason(pr: AttentionablePR): Badge | null {
  if (pr.isDraft) return null;
  if (pr.checkStatus === "failure") return { label: "Checks failing", color: "var(--danger)", soft: "var(--danger-soft)" };
  if (pr.reviewDecision === "CHANGES_REQUESTED") {
    return { label: "Changes requested", color: "var(--danger)", soft: "var(--danger-soft)" };
  }
  if (pr.updatedAt.getTime() < daysAgo(STALE_DAYS).getTime()) {
    return { label: `Stale · ${relativeTime(pr.updatedAt)}`, color: "var(--warning)", soft: "var(--warning-soft)" };
  }
  return null;
}

function Header({ firstName, today }: { firstName: string; today: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h1 className="text-2xl font-semibold text-foreground">
        {greeting()}, {firstName}
      </h1>
      <span className="rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted-faint">{today}</span>
    </div>
  );
}

function Section({ title, first, children }: { title: string; first?: boolean; children: React.ReactNode }) {
  return (
    <div className={first ? "" : "mt-5 border-t border-border pt-5"}>
      <div className="pb-1 text-xs font-semibold uppercase tracking-widest text-muted-faint">{title}</div>
      {children}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex-1 rounded-lg bg-surface-sunken px-3 py-2.5 text-center">
      <div className="text-lg font-semibold text-foreground">{value}</div>
      <div className="text-[11px] text-muted-faint">{label}</div>
    </div>
  );
}

