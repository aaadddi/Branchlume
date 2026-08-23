import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { triggerManualSync, repoSyncStatus } from "@/lib/repos";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { TimelineList } from "@/components/timeline-list/timeline-list";
import { getBranchWindow, getAvatarsFor } from "@/lib/timeline-branches";
import { TIMELINE_WINDOW_SIZE, COMMITS_PAGE_SIZE } from "@/lib/timeline-rows";
import { ContributorsPanel } from "@/components/timeline/contributors-panel";
import { IssuesPanel } from "@/components/timeline/issues-panel";
import { RepoShell } from "@/components/repo-shell";
import { DigestWidget } from "@/components/dashboard/digest-widget";
import { BranchDigestPicker } from "@/components/dashboard/branch-digest-picker";
import { getDigestsForUser, getDigestableBranches, getBranchDigest } from "@/lib/digest-queries";
import { enqueueDigest, enqueueBranchDigest } from "@/lib/queue";
import { checkAllowance } from "@/lib/entitlements";
import { digestWindow, isDigestPeriod, type DigestPeriod } from "@/lib/digest";
import { revalidatePath } from "next/cache";

const CONTRIBUTORS_LIMIT = 6;
const OPEN_ISSUES_LIMIT = 6;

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

  const allowance = await checkAllowance(session.user.id, "digest");
  if (!allowance.allowed) return;

  const branch = formData.get("branch") as string | null;
  if (branch) {
    await enqueueBranchDigest(repoId, branch, session.user.id);
  } else {
    const rawPeriod = formData.get("period") as string | null;
    const { windowStart, windowEnd } = digestWindow(isDigestPeriod(rawPeriod ?? undefined) ? (rawPeriod as DigestPeriod) : "24h");
    await enqueueDigest(repoId, windowStart, windowEnd, session.user.id);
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
        lastSyncError={repo.lastSyncError}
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

  const [branches, recentMainCommits, mainCommitsTotal, contributorRows, authors, openIssues] =
    await Promise.all([
    // Only what RepoShell's header thumbnails and the default-branch label
    // need. The timeline's own branches come a window at a time from
    // getBranchWindow, so this no longer pulls every branch in the repo.
    prisma.branch.findMany({
      where: { repoId: id },
      orderBy: { significanceScore: "desc" },
      take: 4,
      select: {
        name: true,
        baseRefName: true,
        createdAt: true,
        mergedAt: true,
        commitCount: true,
        uniqueAuthors: true,
        significanceScore: true,
        colorIndex: true,
      },
    }),
    // Only the first page — later pages come from /api/repos/[id]/commits.
    // Feature-branch commits aren't in this table at all; the panel fetches
    // those per branch when one is selected.
    prisma.event.findMany({
      where: { repoId: id, type: { in: ["commit", "merge"] } },
      orderBy: { timestamp: "desc" },
      take: COMMITS_PAGE_SIZE,
      select: {
        sha: true,
        messageSummary: true,
        authorLogin: true,
        authorName: true,
        authorAvatarUrl: true,
        timestamp: true,
      },
    }),
    prisma.event.count({ where: { repoId: id, type: { in: ["commit", "merge"] } } }),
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

  const defaultBranchLabel = branches[0]?.baseRefName ?? "main";

  // Just the first window, plus the avatars it needs. Everything past it is
  // fetched by the client from /api/repos/[id]/branches as the user steps.
  const initialWindow = await getBranchWindow({ repoId: id, offset: 0, limit: TIMELINE_WINDOW_SIZE });
  const initialAvatars = await getAvatarsFor(id, initialWindow.branches);

  return (
    <RepoShell
      repo={repo}
      status={status}
      lastSyncError={repo.lastSyncError}
      lastSyncedAt={repo.lastSyncedAt}
      archivedAt={repo.archivedAt}
      topBranches={branches.slice(0, 4)}
      activeTab="timeline"
    >
      <TimelineList
        repoId={id}
        owner={repo.owner}
        repoName={repo.name}
        defaultBranchLabel={defaultBranchLabel}
        initialBranches={initialWindow.branches}
        initialTotal={initialWindow.total}
        initialAvatars={initialAvatars}
        historyComplete={repo.prBackfillDone && repo.prSnapshotBackfillDone}
        mainCommits={recentMainCommits.map((c) => ({
          sha: c.sha,
          messageSummary: c.messageSummary,
          authorLogin: c.authorLogin,
          authorName: c.authorName,
          authorAvatarUrl: c.authorAvatarUrl,
          timestamp: c.timestamp.toISOString(),
        }))}
        mainCommitsTotal={mainCommitsTotal}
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
