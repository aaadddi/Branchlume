import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getSyncedReposForUser } from "@/lib/repos";
import { getSyncHealthForUser, getStaleBranchesForUser, getStaleIssuesForUser } from "@/lib/dashboard-queries";
import { getTopBranchesByRepo } from "@/lib/repo-cards";
import {
  getWidgetConfigForUser,
  setWidgetEnabled,
  pinRepoForUser,
  unpinRepoForUser,
  type SingletonWidgetType,
} from "@/lib/dashboard-widgets";
import { daysAgo, relativeTime } from "@/lib/format";
import { computeTrend, type DailyPoint } from "@/lib/trend";
import { DashboardCustomizePanel } from "@/components/dashboard/customize-panel";
import { DashboardDateFilter, type RangeKey } from "@/components/dashboard/date-range-filter";
import { ReposWidget, type RepoSummary } from "@/components/dashboard/repos-widget";
import { NeedsAttentionWidget, type AttentionPR } from "@/components/dashboard/needs-attention-widget";
import { OpenPRsWidget, type OpenPR } from "@/components/dashboard/open-prs-widget";
import { ActivityWidget, type ActivityEvent } from "@/components/dashboard/activity-widget";
import { OverviewWidget } from "@/components/dashboard/overview-widget";
import { SyncHealthWidget } from "@/components/dashboard/sync-health-widget";
import { StaleBranchesWidget } from "@/components/dashboard/stale-branches-widget";
import { AnomalyWidget } from "@/components/dashboard/anomaly-widget";
import { detectAnomalies } from "@/lib/anomalies";
import { ContributorsWidget } from "@/components/dashboard/contributors-widget";
import { QuietStrip } from "@/components/dashboard/quiet-strip";
import { getContributorsForUser } from "@/lib/contributor-queries";
import { StaleIssuesWidget } from "@/components/dashboard/stale-issues-widget";
import { PinnedReposWidget, type PinnedRepoCard } from "@/components/dashboard/pinned-repos-widget";
import { DigestWidget } from "@/components/dashboard/digest-widget";
import { getDigestsForUser, setRiskFlagReviewed } from "@/lib/digest-queries";
import { digestWindow, isDigestPeriod, type DigestPeriod } from "@/lib/digest";
import { AttributionWidget } from "@/components/dashboard/attribution-widget";
import { RiskWidget } from "@/components/dashboard/risk-widget";
import { getAttributionForUser } from "@/lib/attribution-queries";
import { enqueueDigest } from "@/lib/queue";
import { checkAllowance } from "@/lib/entitlements";
import { userCanReadRepo } from "@/lib/repo-access";

const TREND_DAYS = 14;
const STALE_PR_DAYS = 14;
const ACTIVITY_LIMIT = 6;
// Once a specific range is picked, the range itself is doing the bounding —
// this just caps query cost, not what's "recent enough" to show.
const ACTIVITY_LIMIT_RANGED = 50;

const RANGE_KEYS: readonly RangeKey[] = ["day", "week", "month", "year", "custom"];

/**
 * Resolves the dashboard's date filter into actual bounds. `from: null`
 * means "all" — the two callers that care (Activity, Overview) each fall
 * back to their own pre-filter default behavior in that case, not to some
 * artificially huge date range.
 */
function resolveDashboardRange(sp: { range?: string; from?: string; to?: string }): {
  key: RangeKey;
  from: Date | null;
  to: Date;
  label: string;
} {
  const key = (RANGE_KEYS as string[]).includes(sp.range ?? "") ? (sp.range as RangeKey) : "all";
  const to = new Date();
  if (key === "day") return { key, from: daysAgo(1), to, label: "today" };
  if (key === "week") return { key, from: daysAgo(7), to, label: "this week" };
  if (key === "month") return { key, from: daysAgo(30), to, label: "this month" };
  if (key === "year") return { key, from: daysAgo(365), to, label: "this year" };
  if (key === "custom") {
    const from = sp.from ? new Date(sp.from) : daysAgo(30);
    const customTo = sp.to ? new Date(`${sp.to}T23:59:59.999`) : to;
    return { key, from, to: customTo, label: "in range" };
  }
  return { key: "all", from: null, to, label: "this week" };
}

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

async function toggleWidgetAction(type: SingletonWidgetType, enabled: boolean) {
  "use server";
  const session = await auth();
  if (!session?.user) return;
  await setWidgetEnabled(session.user.id, type, enabled);
  revalidatePath("/dashboard");
}

async function generateDigestAction(formData: FormData) {
  "use server";
  const session = await auth();
  if (!session?.user) return;
  const repoId = formData.get("repoId") as string | null;
  if (!repoId) return;

  // Authorize against the repo itself, not just the form input — a repoId in
  // a POST body is user-controlled, and generating a digest reads the repo's
  // source code.
  const repo = await prisma.repo.findUnique({ where: { id: repoId } });
  if (!repo || !repo.aiEnabled) return;
  if (!(await userCanReadRepo(repo, session.user.id))) return;

  // Enqueue only. The LLM call happens in the worker; this action returns as
  // soon as the job is accepted, so the request never waits on a model.
  // The first of the two entitlement checks (lib/entitlements.ts): refusing
  // here keeps a user's quota from being spent by a job they'd only be told
  // about after it failed. The worker checks again before actually spending.
  const allowance = await checkAllowance(session.user.id, "digest");
  if (!allowance.allowed) return;

  const period = (formData.get("period") as string | null) ?? "24h";
  const { windowStart, windowEnd } = digestWindow(isDigestPeriod(period) ? period : "24h");
  await enqueueDigest(repoId, windowStart, windowEnd, session.user.id);
  revalidatePath("/dashboard");
}

async function toggleRiskFlagAction(digestId: string, rule: string, reviewed: boolean) {
  "use server";
  const session = await auth();
  if (!session?.user) return;
  // Authorization (does this user actually have this digest's repo synced)
  // lives in setRiskFlagReviewed itself, not here — same split as the digest
  // generate action above.
  await setRiskFlagReviewed(session.user.id, digestId, rule, reviewed);
  revalidatePath("/dashboard");
}

async function pinRepoAction(formData: FormData) {
  "use server";
  const session = await auth();
  if (!session?.user) return;
  const repoId = formData.get("repoId") as string | null;
  if (!repoId) return;
  await pinRepoForUser(session.user.id, repoId);
  revalidatePath("/dashboard");
}

async function unpinRepoAction(repoId: string) {
  "use server";
  const session = await auth();
  if (!session?.user) return;
  await unpinRepoForUser(session.user.id, repoId);
  revalidatePath("/dashboard");
}

export default async function Dashboard({ searchParams }: PageProps<"/dashboard">) {
  const session = await auth();
  if (!session?.user) redirect("/");
  const userId = session.user.id;

  const sp = await searchParams;
  const range = resolveDashboardRange({
    range: typeof sp.range === "string" ? sp.range : undefined,
    from: typeof sp.from === "string" ? sp.from : undefined,
    to: typeof sp.to === "string" ? sp.to : undefined,
  });

  // Archived repos live on the Manage Repos page and the sidebar's
  // "Archived" section, not here — excluded before repoIds so every
  // downstream stat (branches, PRs, activity feed) ignores them too.
  const repos = (await getSyncedReposForUser(userId)).filter((r) => !r.archivedAt);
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

  const digestPeriod: DigestPeriod = isDigestPeriod(typeof sp.digest === "string" ? sp.digest : undefined)
    ? (sp.digest as DigestPeriod)
    : "24h";

  const widgetConfig = await getWidgetConfigForUser(userId);
  const pinnedIds = widgetConfig.pinnedRepoIds.filter((id) => repoIds.includes(id));

  const [
    openBranches,
    branchCounts,
    commitCounts,
    lastEvents,
    dailyAggregates,
    recentEvents,
    authors,
    openPRs,
    syncHealthRepos,
    staleBranches,
    anomalies,
    contributors,
    staleIssues,
    pinnedBranchesMap,
    digests,
    attribution,
  ] = await Promise.all([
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
      where: {
        repoId: { in: repoIds },
        granularity: "day",
        bucketStart: range.from ? { gte: range.from, lte: range.to } : { gte: daysAgo(TREND_DAYS) },
      },
      orderBy: { bucketStart: "asc" },
      select: { bucketStart: true, commitCount: true },
    }),
    prisma.event.findMany({
      where: {
        repoId: { in: repoIds },
        type: { in: ["commit", "merge", "pr_merged", "release_tag"] },
        ...(range.from ? { timestamp: { gte: range.from, lte: range.to } } : {}),
      },
      orderBy: { timestamp: "desc" },
      take: range.key === "all" ? ACTIVITY_LIMIT : ACTIVITY_LIMIT_RANGED,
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
    widgetConfig.enabled.sync_health ? getSyncHealthForUser(userId) : Promise.resolve([]),
    widgetConfig.enabled.stale_branches ? getStaleBranchesForUser(userId) : Promise.resolve([]),
    widgetConfig.enabled.unusual ? detectAnomalies(repoIds) : Promise.resolve([]),
    widgetConfig.enabled.contributors ? getContributorsForUser(userId, range.from) : Promise.resolve([]),
    widgetConfig.enabled.stale_issues ? getStaleIssuesForUser(userId) : Promise.resolve([]),
    pinnedIds.length > 0 ? getTopBranchesByRepo(pinnedIds) : Promise.resolve(new Map()),
    widgetConfig.enabled.digest ? getDigestsForUser(userId, digestPeriod) : Promise.resolve([]),
    widgetConfig.enabled.attribution ? getAttributionForUser(userId, range.from) : Promise.resolve(null),
  ]);

  const branchCountByRepo = new Map(branchCounts.map((b) => [b.repoId, b._count._all]));
  const commitCountByRepo = new Map(commitCounts.map((c) => [c.repoId, c._count._all]));
  const totalOpenBranches = openBranches.filter((b) => !b.mergedAt).length;
  const totalContributors = new Set(authors.map((a) => a.login ?? a.email ?? "unknown")).size;

  const repoSummaries: RepoSummary[] = repos
    .map((r, i) => ({
      repoId: r.repoId,
      owner: r.owner,
      name: r.name,
      status: r.status,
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
  // "All" still means "this week within the 14-day trend window" (unchanged
  // default behavior) — once a specific range is picked, trendPoints is
  // already scoped to exactly that range, so the whole thing sums instead
  // of re-filtering to a fixed 7 days.
  const commitsInRange =
    range.key === "all"
      ? trendPoints.filter((p) => new Date(p.bucketStart).getTime() >= daysAgo(7).getTime()).reduce((sum, p) => sum + p.value, 0)
      : trendPoints.reduce((sum, p) => sum + p.value, 0);
  const trend = computeTrend(trendPoints);

  /**
   * How many rows a glance widget shows.
   *
   * Every list widget rendered its whole array, which put three cards at 764px
   * on a 634px viewport — each one taller than the screen it was meant to be
   * glanced at. Grid rows stretch to their tallest sibling, so one unbounded
   * list also inflated every short widget beside it. Each of these widgets
   * links to a full view; the card is the summary.
   */
  const GLANCE_ROWS = 4;

  const activityEvents: ActivityEvent[] = recentEvents.map((e) => ({
    id: e.id,
    type: e.type,
    authorLogin: e.authorLogin,
    authorName: e.authorName,
    messageSummary: e.messageSummary,
    timestamp: e.timestamp,
    repoId: e.repo.id,
    owner: e.repo.owner,
    name: e.repo.name,
  }));

  const openPRItems: OpenPR[] = openPRs.map((pr) => ({
    repoId: pr.repo.id,
    owner: pr.repo.owner,
    name: pr.repo.name,
    number: pr.number,
    title: pr.title,
    isDraft: pr.isDraft,
    authorLogin: pr.authorLogin,
    updatedAt: pr.updatedAt,
    checkStatus: pr.checkStatus,
    reviewDecision: pr.reviewDecision,
  }));

  const attentionPRs: AttentionPR[] = openPRs
    .map((pr) => ({ pr, reason: prAttentionReason(pr) }))
    .filter((x): x is { pr: (typeof openPRs)[number]; reason: NonNullable<ReturnType<typeof prAttentionReason>> } => x.reason !== null)
    .map(({ pr, reason }) => ({
      repoId: pr.repo.id,
      owner: pr.repo.owner,
      name: pr.repo.name,
      number: pr.number,
      title: pr.title,
      reason,
    }));

  const pinnedRepos: PinnedRepoCard[] = repos
    .filter((r) => pinnedIds.includes(r.repoId))
    .map((r) => ({
      repoId: r.repoId,
      owner: r.owner,
      name: r.name,
      status: r.status,
      branches: pinnedBranchesMap.get(r.repoId) ?? [],
      commitCount: commitCountByRepo.get(r.repoId) ?? 0,
      branchCount: branchCountByRepo.get(r.repoId) ?? 0,
    }));
  const availableToPin = repos.filter((r) => !pinnedIds.includes(r.repoId));

  return (
    <div className="p-6 sm:p-10">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Header
          firstName={firstName}
          today={today}
          dateFilter={{
            range: range.key,
            from: typeof sp.from === "string" ? sp.from : undefined,
            to: typeof sp.to === "string" ? sp.to : undefined,
          }}
        />
        <DashboardCustomizePanel enabled={widgetConfig.enabled} toggleAction={toggleWidgetAction} />
      </div>

      {/* Enabled, but with nothing in them. Rendered as one line rather than
          a card each — see QuietStrip. */}
      {(() => {
        const quiet: Array<{ label: string; note: string }> = [];
        if (widgetConfig.enabled.needs_attention && attentionPRs.length === 0)
          quiet.push({ label: "Needs attention", note: "No PR has failing checks, changes requested, or has gone stale." });
        if (widgetConfig.enabled.open_prs && openPRItems.length === 0)
          quiet.push({ label: "Open PRs", note: "Nothing open right now." });
        if (widgetConfig.enabled.sync_health && syncHealthRepos.length === 0)
          quiet.push({ label: "Sync health", note: "Every repo synced without error." });
        if (widgetConfig.enabled.stale_branches && staleBranches.length === 0)
          quiet.push({ label: "Stale branches", note: "No open branch has gone quiet." });
        if (widgetConfig.enabled.stale_issues && staleIssues.length === 0)
          quiet.push({ label: "Stale issues", note: "No open issue has gone quiet." });
        if (widgetConfig.enabled.unusual && anomalies.length === 0)
          quiet.push({ label: "Unusual changes", note: "Recent pull requests are all close to this repo's usual size." });
        if (widgetConfig.enabled.activity && activityEvents.length === 0)
          quiet.push({ label: "Activity", note: "Nothing synced yet." });
        if (widgetConfig.enabled.contributors && contributors.length === 0)
          quiet.push({ label: "Contributors", note: "No commits in this range." });
        // Mirrors RiskWidget's own emptiness test. Kept in step by the guard
        // below rendering on exactly the inverse condition, so the widget and
        // the strip can never both claim this slot.
        if (widgetConfig.enabled.risk && digests.length > 0 && !digests.some((d) => d.riskFlags.length > 0))
          quiet.push({ label: "Needs your eyes", note: "No migrations, auth changes, or deleted tests flagged." });
        return <div className="mt-4"><QuietStrip items={quiet} /></div>;
      })()}

      {/* Three columns on a wide screen, not two. These widgets are short
          lists and stat blocks; at two columns each card stretched to fill a
          half-width row and the page became a scroll. Full-width is reserved
          for the few that genuinely need it. */}
      {/* Masonry, not a grid.
      
          These cards have genuinely different natural heights — a stat block is
          a third of a list — and in a grid every row is as tall as its tallest
          member, so a short widget leaves a hole beneath it that reads as
          broken layout rather than as a short widget. Columns pack instead.
      
          The trade is reading order: content flows down column one before
          column two, so ordering below is priority order down a column rather
          than across a row. Full-width widgets cannot participate in a column
          flow, so they sit outside it, below. */}
      <div className="mt-4 columns-1 gap-3 md:columns-2 xl:columns-3 [&>*]:mb-3 [&>*]:break-inside-avoid-column">
        {/* First, because "what happened while I was away" is the question the
            product exists to answer. */}
        {widgetConfig.enabled.digest && (
          <DigestWidget digests={digests} generateAction={generateDigestAction} period={digestPeriod} />
        )}
        {widgetConfig.enabled.risk && (digests.length === 0 || digests.some((d) => d.riskFlags.length > 0)) && (
          <RiskWidget digests={digests} toggleAction={toggleRiskFlagAction} />
        )}
        {widgetConfig.enabled.needs_attention && attentionPRs.length > 0 && (
          <NeedsAttentionWidget prs={attentionPRs.slice(0, GLANCE_ROWS)} />
        )}
        {widgetConfig.enabled.unusual && anomalies.length > 0 && <AnomalyWidget anomalies={anomalies.slice(0, 1)} />}
        {widgetConfig.enabled.attribution && attribution && attribution.total > 0 && (
          // range.label is "this week" for the unfiltered "all" case (the
          // Overview widget's default framing); attribution with from=null
          // genuinely counts everything, so it needs the honest label.
          <AttributionWidget stats={attribution} rangeLabel={range.from ? range.label : "all time"} />
        )}
        {widgetConfig.enabled.contributors && contributors.length > 0 && (
          <ContributorsWidget
            contributors={contributors.slice(0, GLANCE_ROWS)}
            rangeLabel={range.from ? range.label : "all time"}
          />
        )}
        {widgetConfig.enabled.open_prs && openPRItems.length > 0 && (
          <OpenPRsWidget prs={openPRItems.slice(0, GLANCE_ROWS)} />
        )}
        {widgetConfig.enabled.activity && activityEvents.length > 0 && (
          <ActivityWidget events={activityEvents.slice(0, GLANCE_ROWS)} />
        )}
        {widgetConfig.enabled.sync_health && syncHealthRepos.length > 0 && (
          <SyncHealthWidget repos={syncHealthRepos.slice(0, GLANCE_ROWS)} />
        )}
        {widgetConfig.enabled.stale_branches && staleBranches.length > 0 && (
          <StaleBranchesWidget branches={staleBranches.slice(0, GLANCE_ROWS)} />
        )}
        {widgetConfig.enabled.stale_issues && staleIssues.length > 0 && (
          <StaleIssuesWidget issues={staleIssues.slice(0, GLANCE_ROWS)} />
        )}
      </div>

      {/* The wide ones, outside the column flow. Each is a table or a card grid
          that needs the full width to be readable at all. */}
      <div className="grid grid-cols-1 gap-3">
        {widgetConfig.enabled.repos && <ReposWidget repos={repoSummaries} />}
        {widgetConfig.enabled.overview && (
          <div>
            <OverviewWidget
              repoCount={repos.length}
              branchCount={totalOpenBranches}
              contributorCount={totalContributors}
              commitsInRange={commitsInRange}
              rangeLabel={range.label}
              trend={trend}
              trendPoints={trendPoints}
            />
          </div>
        )}
        <div>
          <PinnedReposWidget
            repos={pinnedRepos}
            availableRepos={availableToPin}
            pinAction={pinRepoAction}
            unpinAction={unpinRepoAction}
          />
        </div>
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
  if (pr.updatedAt.getTime() < daysAgo(STALE_PR_DAYS).getTime()) {
    return { label: `Stale · ${relativeTime(pr.updatedAt)}`, color: "var(--warning)", soft: "var(--warning-soft)" };
  }
  return null;
}

function Header({
  firstName,
  today,
  dateFilter,
}: {
  firstName: string;
  today: string;
  /** Omitted on the empty-state (no repos yet) render — nothing to filter. */
  dateFilter?: { range: RangeKey; from?: string; to?: string };
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-2">
      <h1 className="text-2xl font-semibold text-foreground">
        {greeting()}, {firstName}
      </h1>
      <span className="rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted-faint">{today}</span>
      {dateFilter && <DashboardDateFilter range={dateFilter.range} from={dateFilter.from} to={dateFilter.to} />}
    </div>
  );
}
