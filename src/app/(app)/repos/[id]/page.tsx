import { notFound } from "next/navigation";
import Link from "next/link";
import type { ReactNode } from "react";
import { prisma } from "@/lib/prisma";
import { triggerManualSync } from "@/lib/repos";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { TimelineClient } from "@/components/timeline/timeline-client";
import { BranchThumbnail, type ThumbnailBranch } from "@/components/branch-thumbnail";
import { StatusPill, type SyncStatus } from "@/components/status-pill";
import type { DailyPoint } from "@/lib/trend";

const STAT_TREND_DAYS = 14;

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

async function resync(repoId: string, syncAsUserId: string) {
  "use server";
  // Re-checked at call time, not just gated by hiding the button — a bound
  // server action is still directly callable, so the session check has to
  // live here. Also guards against a stale binding outliving a sign-out.
  const session = await auth();
  if (!session?.user || session.user.id !== syncAsUserId) return;
  // Silent no-op if the cooldown blocks it — matches this codebase's
  // existing server-action convention (e.g. dashboard's submitRepo) of not
  // wiring a toast/banner for every possible rejection.
  await triggerManualSync(repoId, syncAsUserId);
}

export default async function RepoTimeline({
  params,
}: PageProps<"/repos/[id]">) {
  const { id } = await params;
  const repo = await prisma.repo.findUnique({ where: { id } });
  if (!repo) notFound();

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) notFound();

  const [commitCount, branchCount, contributorCount, firstEvent, lastEvent] = await Promise.all([
    prisma.event.count({ where: { repoId: id, type: { in: ["commit", "merge"] } } }),
    prisma.branch.count({ where: { repoId: id } }),
    prisma.author.count({ where: { repoId: id } }),
    prisma.event.findFirst({
      where: { repoId: id, type: { in: ["commit", "merge"] } },
      orderBy: { timestamp: "asc" },
    }),
    prisma.event.findFirst({
      where: { repoId: id, type: { in: ["commit", "merge"] } },
      orderBy: { timestamp: "desc" },
    }),
  ]);

  const status = repo.lastSyncedAt ? "synced" : repo.lastSyncedCursor ? "syncing" : "pending";

  if (!repo.lastSyncedAt || commitCount === 0 || !firstEvent || !lastEvent) {
    return (
      <Shell repo={repo} status={status} topBranches={[]}>
        <p className="rounded-2xl border border-dashed border-border bg-surface p-8 text-sm text-muted">
          No data yet &mdash; the sync worker may still be processing this repo.
        </p>
      </Shell>
    );
  }

  const [branches, releases, initialBuckets, dailyBuckets] = await Promise.all([
    prisma.branch.findMany({
      where: { repoId: id },
      orderBy: { significanceScore: "desc" },
      select: {
        name: true,
        baseSha: true,
        baseRefName: true,
        headSha: true,
        createdAt: true,
        mergedAt: true,
        commitCount: true,
        uniqueAuthors: true,
        significanceScore: true,
        colorIndex: true,
      },
    }),
    prisma.event.findMany({
      where: { repoId: id, type: "release_tag" },
      orderBy: { timestamp: "asc" },
      select: { sha: true, timestamp: true, messageSummary: true },
    }),
    prisma.aggregate.findMany({
      where: { repoId: id, granularity: "month" },
      orderBy: { bucketStart: "asc" },
      select: { bucketStart: true, commitCount: true, mergeCount: true, uniqueAuthors: true },
    }),
    prisma.aggregate.findMany({
      where: {
        repoId: id,
        granularity: "day",
        bucketStart: { gte: daysAgo(STAT_TREND_DAYS) },
      },
      orderBy: { bucketStart: "asc" },
      select: { bucketStart: true, commitCount: true, uniqueAuthors: true },
    }),
  ]);

  const commitTrend: DailyPoint[] = dailyBuckets.map((b) => ({ bucketStart: b.bucketStart, value: b.commitCount }));
  const contributorTrend: DailyPoint[] = dailyBuckets.map((b) => ({ bucketStart: b.bucketStart, value: b.uniqueAuthors }));

  return (
    <Shell repo={repo} status={status} topBranches={branches.slice(0, 4)}>
      <TimelineClient
        repoId={id}
        windowStart={firstEvent.timestamp.toISOString()}
        windowEnd={lastEvent.timestamp.toISOString()}
        commitCount={commitCount}
        branchCount={branchCount}
        contributorCount={contributorCount}
        commitTrend={commitTrend}
        contributorTrend={contributorTrend}
        resyncAction={userId ? resync.bind(null, repo.id, userId) : undefined}
        initialBuckets={initialBuckets.map((b) => ({
          bucketStart: b.bucketStart.toISOString(),
          commitCount: b.commitCount,
          mergeCount: b.mergeCount,
          uniqueAuthors: b.uniqueAuthors,
        }))}
        branches={branches.map((b) => ({
          name: b.name,
          baseSha: b.baseSha,
          baseRefName: b.baseRefName,
          headSha: b.headSha,
          createdAt: b.createdAt.toISOString(),
          mergedAt: b.mergedAt ? b.mergedAt.toISOString() : null,
          commitCount: b.commitCount,
          uniqueAuthors: b.uniqueAuthors,
          significanceScore: b.significanceScore,
          colorIndex: b.colorIndex,
        }))}
        releases={releases.map((r) => ({
          name: r.messageSummary ?? "release",
          sha: r.sha,
          timestamp: r.timestamp.toISOString(),
        }))}
      />
    </Shell>
  );
}

function Shell({
  repo,
  status,
  topBranches,
  children,
}: {
  repo: { id: string; owner: string; name: string };
  status: SyncStatus;
  topBranches: ThumbnailBranch[];
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 md:px-8 2xl:max-w-[1700px]">
        <Link href="/" className="text-sm text-muted hover:text-foreground">
          &larr; back
        </Link>

        <div className="mt-4 flex items-center gap-3">
          <div className="flex h-11 w-16 items-center justify-center rounded-xl border border-border bg-surface shadow-card">
            <BranchThumbnail branches={topBranches} width={56} height={30} />
          </div>
          <div>
            <div className="text-lg font-semibold">{repo.name}</div>
            <div className="flex items-center gap-2 text-xs text-muted">
              {repo.owner}
              <StatusPill status={status} />
            </div>
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}
