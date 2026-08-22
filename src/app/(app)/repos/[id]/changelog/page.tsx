import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { RepoShell } from "@/components/repo-shell";
import { relativeTime } from "@/lib/format";
import { groupByRelease, type ChangelogEntry } from "@/lib/changelog";

export default async function ChangelogPage({ params }: PageProps<"/repos/[id]/changelog">) {
  const { id } = await params;
  const repo = await prisma.repo.findUnique({ where: { id } });
  if (!repo) notFound();

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) notFound();

  const status = repo.lastSyncedAt ? "synced" : repo.lastSyncedCursor ? "syncing" : "pending";

  const [tags, mergedEvents, mergedPRs, topBranches] = await Promise.all([
    prisma.event.findMany({
      where: { repoId: id, type: "release_tag" },
      orderBy: { timestamp: "desc" },
      select: { timestamp: true, messageSummary: true },
    }),
    prisma.event.findMany({
      where: { repoId: id, type: "pr_merged" },
      orderBy: { timestamp: "desc" },
      select: { timestamp: true, messageSummary: true, authorLogin: true, branch: true },
    }),
    // Diff stats aren't on the Event row — enrich by joining back to the PR
    // snapshot (Branchlume roadmap Phase 3), same head-ref-name match as
    // Phase 2's branch lanes.
    prisma.pullRequest.findMany({
      where: { repoId: id, state: "merged" },
      select: { headRefName: true, number: true, additions: true, deletions: true },
    }),
    prisma.branch.findMany({
      where: { repoId: id },
      orderBy: { significanceScore: "desc" },
      take: 4,
      select: { createdAt: true, mergedAt: true, colorIndex: true },
    }),
  ]);

  const prByBranch = new Map(mergedPRs.map((pr) => [pr.headRefName, pr]));

  const entries: ChangelogEntry[] = mergedEvents.map((e) => {
    const parsed = e.messageSummary?.match(/^#(\d+)\s+(.*)$/);
    const pr = e.branch ? prByBranch.get(e.branch) : undefined;
    return {
      number: parsed ? Number(parsed[1]) : (pr?.number ?? null),
      title: parsed ? parsed[2] : (e.messageSummary ?? "Merged"),
      authorLogin: e.authorLogin,
      timestamp: e.timestamp,
      additions: pr?.additions ?? null,
      deletions: pr?.deletions ?? null,
    };
  });

  const groups = groupByRelease(entries, tags);

  return (
    <RepoShell repo={repo} status={status} lastSyncError={repo.lastSyncError} topBranches={topBranches} activeTab="changelog">
      <div className="mx-auto max-w-[900px] px-4 py-8 sm:px-6 md:px-8">
        {groups.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-surface p-8 text-center text-sm text-muted">
            No merged pull requests yet.
          </p>
        ) : (
          <div className="flex flex-col gap-10">
            {groups.map((g, i) => (
              <section key={i}>
                <div className="mb-4 flex items-baseline gap-2">
                  <h2 className="font-mono text-lg font-semibold text-foreground">{g.label}</h2>
                  {g.date && (
                    <span className="text-xs text-muted-faint">
                      {g.date.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}
                    </span>
                  )}
                </div>

                {g.entries.length === 0 ? (
                  <p className="text-sm text-muted-faint">No changes in this release.</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
                    {g.entries.map((e, j) => (
                      <li key={j} className="px-4 py-3">
                        <div className="text-sm text-foreground">
                          {e.title}
                          {e.number && <span className="ml-1.5 font-mono text-xs text-muted-faint">#{e.number}</span>}
                        </div>
                        <div className="mt-0.5 text-xs text-muted-faint">
                          {e.authorLogin ?? "unknown"} &middot; {relativeTime(e.timestamp)}
                          {e.additions !== null && e.deletions !== null && (
                            <>
                              {" "}
                              &middot; <span style={{ color: "var(--success)" }}>+{e.additions}</span>{" "}
                              <span style={{ color: "var(--danger)" }}>-{e.deletions}</span>
                            </>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        )}
      </div>
    </RepoShell>
  );
}
