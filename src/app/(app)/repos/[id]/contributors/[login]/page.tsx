import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { RepoShell } from "@/components/repo-shell";
import { relativeTime, daysAgo } from "@/lib/format";
import { repoIconColor } from "@/lib/repo-color";
import { Sparkline } from "@/components/sparkline";
import type { DailyPoint } from "@/lib/trend";

const TREND_DAYS = 90;
const RECENT_LIMIT = 20;

export default async function ContributorDetailPage({ params }: PageProps<"/repos/[id]/contributors/[login]">) {
  const { id, login: loginParam } = await params;
  const login = decodeURIComponent(loginParam);
  const repo = await prisma.repo.findUnique({ where: { id } });
  if (!repo) notFound();

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) notFound();

  const status = repo.lastSyncedAt ? "synced" : repo.lastSyncedCursor ? "syncing" : "pending";

  const [author, stats, recentEvents, mergedPRCount, topBranches] = await Promise.all([
    prisma.author.findFirst({ where: { repoId: id, login }, select: { name: true } }),
    prisma.event.aggregate({
      where: { repoId: id, authorLogin: login, type: { in: ["commit", "merge"] } },
      _count: { _all: true },
      _min: { timestamp: true },
      _max: { timestamp: true },
    }),
    prisma.event.findMany({
      where: { repoId: id, authorLogin: login, type: { in: ["commit", "merge"] } },
      orderBy: { timestamp: "desc" },
      take: RECENT_LIMIT,
      select: { sha: true, timestamp: true, messageSummary: true },
    }),
    prisma.pullRequest.count({ where: { repoId: id, authorLogin: login, state: "merged" } }),
    prisma.branch.findMany({
      where: { repoId: id },
      orderBy: { significanceScore: "desc" },
      take: 4,
      select: { createdAt: true, mergedAt: true, colorIndex: true },
    }),
  ]);

  // Neither this author nor this repo has any commits from them — treat as unknown.
  if (stats._count._all === 0) notFound();

  const trendEvents = await prisma.event.findMany({
    where: {
      repoId: id,
      authorLogin: login,
      type: { in: ["commit", "merge"] },
      timestamp: { gte: daysAgo(TREND_DAYS) },
    },
    select: { timestamp: true },
  });
  const dailyByDate = new Map<string, number>();
  for (const e of trendEvents) {
    const key = e.timestamp.toISOString().slice(0, 10);
    dailyByDate.set(key, (dailyByDate.get(key) ?? 0) + 1);
  }
  const trendPoints: DailyPoint[] = [...dailyByDate.entries()]
    .map(([bucketStart, value]) => ({ bucketStart, value }))
    .sort((a, b) => (a.bucketStart < b.bucketStart ? -1 : 1));

  return (
    <RepoShell repo={repo} status={status} lastSyncError={repo.lastSyncError} topBranches={topBranches} activeTab="contributors">
      <div className="mx-auto max-w-[900px] px-4 py-8 sm:px-6 md:px-8">
        <Link href={`/repos/${id}/contributors`} className="text-sm text-muted hover:text-foreground">
          &larr; all contributors
        </Link>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white"
              style={{ backgroundColor: repoIconColor(login) }}
            >
              {login.slice(0, 2).toUpperCase()}
            </span>
            <div>
              <div className="text-lg font-semibold text-foreground">{author?.name ?? login}</div>
              <div className="text-xs text-muted">
                {login} &middot; first contribution {relativeTime(stats._min.timestamp)} &middot; last{" "}
                {relativeTime(stats._max.timestamp)}
              </div>
            </div>
          </div>
          <Sparkline id={`contributor-${login}`} points={trendPoints} width={160} height={36} className="hidden sm:block" />
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <StatCard value={stats._count._all} label="Commits" />
          <StatCard value={mergedPRCount} label="Merged PRs" />
          <StatCard value={`${trendPoints.length}d`} label="Active days (90d)" />
        </div>

        <h2 className="mb-2 mt-8 text-xs font-semibold uppercase tracking-widest text-muted-faint">Recent commits</h2>
        {recentEvents.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-surface p-6 text-center text-sm text-muted">
            No commits recorded.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {recentEvents.map((e, i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-2.5">
                {e.sha && (
                  <span className="w-fit shrink-0 rounded bg-surface-sunken px-1.5 py-0.5 font-mono text-[11px] text-muted">
                    {e.sha.slice(0, 7)}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">{e.messageSummary ?? "(no message)"}</span>
                <span className="shrink-0 text-xs text-muted-faint">{relativeTime(e.timestamp)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </RepoShell>
  );
}

function StatCard({ value, label }: { value: string | number; label: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface-sunken px-4 py-3 text-center">
      <div className="text-lg font-semibold text-foreground">{value}</div>
      <div className="text-[11px] text-muted-faint">{label}</div>
    </div>
  );
}
