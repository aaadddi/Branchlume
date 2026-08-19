import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { triggerManualSync, repoSyncStatus } from "@/lib/repos";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { TimelineClient } from "@/components/timeline/timeline-client";
import { RepoShell } from "@/components/repo-shell";
import { daysAgo } from "@/lib/format";
import type { DailyPoint } from "@/lib/trend";

const STAT_TREND_DAYS = 14;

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

  const status = repoSyncStatus(repo);

  if (!repo.lastSyncedAt || commitCount === 0 || !firstEvent || !lastEvent) {
    return (
      <RepoShell
        repo={repo}
        status={status}
        lastSyncedAt={repo.lastSyncedAt}
        archivedAt={repo.archivedAt}
        topBranches={[]}
        activeTab="timeline"
      >
        {status === "failed" ? (
          <div className="rounded-2xl border border-dashed p-8 text-sm" style={{ borderColor: "var(--danger)" }}>
            <p className="font-medium" style={{ color: "var(--danger)" }}>
              Sync failed
            </p>
            {repo.lastSyncError && <p className="mt-1 text-muted">{repo.lastSyncError}</p>}
            {userId && !repo.archivedAt && (
              <form action={resync.bind(null, repo.id, userId)} className="mt-4">
                <button
                  type="submit"
                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
                >
                  &#8635; Re-sync repo
                </button>
              </form>
            )}
          </div>
        ) : (
          <p className="flex items-center gap-2 rounded-2xl border border-dashed border-border bg-surface p-8 text-sm text-muted">
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full" style={{ backgroundColor: "var(--info)" }} />
            {status === "syncing"
              ? "Syncing… this page will update on its own once it's done."
              : "Queued to sync — this page will update on its own once it starts."}
          </p>
        )}
      </RepoShell>
    );
  }

  const [branches, releases, initialBuckets, dailyBuckets, pullRequests] = await Promise.all([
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
    // Every known PR for this repo, matched to branches by head ref name below —
    // gives each lane its live CI/review state and real diff stats instead of
    // just merged/unmerged (Branchlume roadmap Phase 2).
    prisma.pullRequest.findMany({
      where: { repoId: id },
      select: {
        number: true,
        headRefName: true,
        updatedAt: true,
        checkStatus: true,
        reviewDecision: true,
        additions: true,
        deletions: true,
        changedFiles: true,
      },
    }),
  ]);

  // If a branch name was reused (rare, but possible after delete+recreate),
  // keep only the most recently updated PR for that ref.
  const prByBranch = new Map<string, (typeof pullRequests)[number]>();
  for (const pr of pullRequests) {
    const existing = prByBranch.get(pr.headRefName);
    if (!existing || pr.updatedAt > existing.updatedAt) prByBranch.set(pr.headRefName, pr);
  }

  const commitTrend: DailyPoint[] = dailyBuckets.map((b) => ({ bucketStart: b.bucketStart, value: b.commitCount }));
  const contributorTrend: DailyPoint[] = dailyBuckets.map((b) => ({ bucketStart: b.bucketStart, value: b.uniqueAuthors }));

  return (
    <RepoShell
      repo={repo}
      status={status}
      lastSyncedAt={repo.lastSyncedAt}
      archivedAt={repo.archivedAt}
      topBranches={branches.slice(0, 4)}
      activeTab="timeline"
    >
      <TimelineClient
        repoId={id}
        windowStart={firstEvent.timestamp.toISOString()}
        windowEnd={lastEvent.timestamp.toISOString()}
        commitCount={commitCount}
        branchCount={branchCount}
        contributorCount={contributorCount}
        commitTrend={commitTrend}
        contributorTrend={contributorTrend}
        resyncAction={userId && !repo.archivedAt ? resync.bind(null, repo.id, userId) : undefined}
        initialBuckets={initialBuckets.map((b) => ({
          bucketStart: b.bucketStart.toISOString(),
          commitCount: b.commitCount,
          mergeCount: b.mergeCount,
          uniqueAuthors: b.uniqueAuthors,
        }))}
        branches={branches.map((b) => {
          const pr = prByBranch.get(b.name);
          return {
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
            prNumber: pr?.number ?? null,
            checkStatus: pr?.checkStatus ?? null,
            reviewDecision: pr?.reviewDecision ?? null,
            additions: pr?.additions ?? null,
            deletions: pr?.deletions ?? null,
            changedFiles: pr?.changedFiles ?? null,
          };
        })}
        releases={releases.map((r) => ({
          name: r.messageSummary ?? "release",
          sha: r.sha,
          timestamp: r.timestamp.toISOString(),
        }))}
      />
    </RepoShell>
  );
}
