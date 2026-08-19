import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { triggerManualSync, repoSyncStatus } from "@/lib/repos";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { TimelineClient } from "@/components/timeline/timeline-client";
import { ContributorsPanel } from "@/components/timeline/contributors-panel";
import { IssuesPanel } from "@/components/timeline/issues-panel";
import { RepoShell } from "@/components/repo-shell";
import { DigestWidget } from "@/components/dashboard/digest-widget";
import { BranchDigestPicker } from "@/components/dashboard/branch-digest-picker";
import { getDigestsForUser, getDigestableBranches, getBranchDigest } from "@/lib/digest-queries";
import { enqueueDigest, enqueueBranchDigest } from "@/lib/queue";
import { digestWindow, isDigestPeriod, type DigestPeriod } from "@/lib/digest";
import { revalidatePath } from "next/cache";

const RECENT_COMMITS_LIMIT = 8;
const CONTRIBUTORS_LIMIT = 6;
const OPEN_ISSUES_LIMIT = 6;
const COMMIT_BRANCH_TABS = 3;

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

async function generateRepoDigestAction(formData: FormData) {
  "use server";
  const session = await auth();
  if (!session?.user) return;
  const repoId = formData.get("repoId") as string | null;
  if (!repoId) return;

  const repo = await prisma.repo.findUnique({ where: { id: repoId } });
  if (!repo || !repo.aiEnabled) return;
  if (!(await userCanReadRepo(repo, session.user.id))) return;

  const branch = formData.get("branch") as string | null;
  if (branch) {
    await enqueueBranchDigest(repoId, branch);
  } else {
    const rawPeriod = formData.get("period") as string | null;
    const { windowStart, windowEnd } = digestWindow(isDigestPeriod(rawPeriod ?? undefined) ? (rawPeriod as DigestPeriod) : "24h");
    await enqueueDigest(repoId, windowStart, windowEnd);
  }
  revalidatePath(`/repos/${repoId}`);
}

export default async function RepoTimeline({
  params,
  searchParams,
}: PageProps<"/repos/[id]">) {
  const { id } = await params;
  const sp = (await searchParams) as Record<string, string | string[] | undefined>;
  const repo = await prisma.repo.findUnique({ where: { id } });
  if (!repo) notFound();

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) notFound();

  const digestPeriod: DigestPeriod = isDigestPeriod(typeof sp.digest === "string" ? sp.digest : undefined)
    ? (sp.digest as DigestPeriod)
    : "24h";
  const selectedBranch = typeof sp.branch === "string" ? sp.branch : null;

  const [digestableBranches, repoDigest] = repo.aiEnabled && userId
    ? await Promise.all([
        getDigestableBranches(id),
        selectedBranch
          ? getBranchDigest(id, selectedBranch)
          : (await getDigestsForUser(userId, digestPeriod)).find((d) => d.repoId === id),
      ])
    : [[], undefined];

  const [commitCount, firstEvent, lastEvent] = await Promise.all([
    prisma.event.count({ where: { repoId: id, type: { in: ["commit", "merge"] } } }),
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

  const [branches, releases, initialBuckets, pullRequests, recentMainCommits, contributorRows, authors, openIssues] =
    await Promise.all([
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
    // Default-branch commits only — feature-branch commits aren't eagerly
    // synced (see CommitsPanel), lazy-fetched client-side on demand instead.
    prisma.event.findMany({
      where: { repoId: id, type: { in: ["commit", "merge"] } },
      orderBy: { timestamp: "desc" },
      take: RECENT_COMMITS_LIMIT,
      select: { sha: true, messageSummary: true, authorLogin: true, authorName: true, authorAvatarUrl: true, timestamp: true },
    }),
    prisma.event.groupBy({
      by: ["authorLogin"],
      where: { repoId: id, type: { in: ["commit", "merge"] }, authorLogin: { not: null } },
      _count: { _all: true },
      _max: { timestamp: true },
    }),
    prisma.author.findMany({ where: { repoId: id }, select: { login: true, name: true, avatarUrl: true } }),
    prisma.issue.findMany({
      where: { repoId: id, state: "open" },
      orderBy: { updatedAt: "desc" },
      take: OPEN_ISSUES_LIMIT,
      select: { number: true, title: true, authorLogin: true, labels: true, commentCount: true, updatedAt: true },
    }),
  ]);

  // If a branch name was reused (rare, but possible after delete+recreate),
  // keep only the most recently updated PR for that ref.
  const prByBranch = new Map<string, (typeof pullRequests)[number]>();
  for (const pr of pullRequests) {
    const existing = prByBranch.get(pr.headRefName);
    if (!existing || pr.updatedAt > existing.updatedAt) prByBranch.set(pr.headRefName, pr);
  }

  const nameByLogin = new Map(authors.map((a) => [a.login, a.name]));
  const avatarByLogin = new Map(authors.map((a) => [a.login, a.avatarUrl]));
  const contributors = contributorRows
    .map((r) => ({
      login: r.authorLogin as string,
      name: nameByLogin.get(r.authorLogin as string) ?? null,
      avatarUrl: avatarByLogin.get(r.authorLogin as string) ?? null,
      commitCount: r._count._all,
      lastContribution: r._max.timestamp as Date,
    }))
    .sort((a, b) => b.commitCount - a.commitCount)
    .slice(0, CONTRIBUTORS_LIMIT);

  // Most-significant open branches other than the default one — that one's
  // already covered by recentMainCommits (server-rendered, no fetch needed).
  const commitBranchTabs = branches
    .filter((b) => !b.mergedAt)
    .slice(0, COMMIT_BRANCH_TABS)
    .map((b) => b.name);
  const defaultBranchLabel = branches[0]?.baseRefName ?? "main";
  // Every other branch, chips or not — the dropdown next to the chips in
  // CommitsPanel, for reaching a branch that didn't make the top-3 cut
  // (e.g. a merged one, or an open one past the significance cutoff).
  const moreBranches = branches.map((b) => b.name).filter((n) => n !== defaultBranchLabel && !commitBranchTabs.includes(n));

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
        owner={repo.owner}
        repoName={repo.name}
        windowStart={firstEvent.timestamp.toISOString()}
        windowEnd={lastEvent.timestamp.toISOString()}
        now={new Date().toISOString()}
        resyncAction={userId && !repo.archivedAt ? resync.bind(null, repo.id, userId) : undefined}
        defaultBranchLabel={defaultBranchLabel}
        mainCommits={recentMainCommits.map((c) => ({
          sha: c.sha,
          messageSummary: c.messageSummary,
          authorLogin: c.authorLogin,
          authorName: c.authorName,
          authorAvatarUrl: c.authorAvatarUrl,
          timestamp: c.timestamp.toISOString(),
        }))}
        commitBranchTabs={commitBranchTabs}
        moreBranches={moreBranches}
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

      <div className="mx-auto max-w-[1400px] px-4 pb-10 sm:px-6 md:px-8 2xl:max-w-[1700px]">
        {repoDigest && (
          <div className="mb-4">
            <DigestWidget
              digests={[repoDigest]}
              generateAction={generateRepoDigestAction}
              period={digestPeriod}
              basePath={`/repos/${id}`}
              branchPicker={<BranchDigestPicker branches={digestableBranches} selected={selectedBranch} />}
            />
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <ContributorsPanel repoId={id} contributors={contributors} />
          <IssuesPanel repoId={id} owner={repo.owner} repoName={repo.name} issues={openIssues} />
        </div>
      </div>
    </RepoShell>
  );
}
