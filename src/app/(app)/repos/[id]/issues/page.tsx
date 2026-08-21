import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { RepoShell } from "@/components/repo-shell";
import { relativeTime } from "@/lib/format";

export default async function IssuesPage({ params, searchParams }: PageProps<"/repos/[id]/issues">) {
  const { id } = await params;
  const { state: stateParam } = await searchParams;
  const state = stateParam === "closed" ? "closed" : "open";

  const repo = await prisma.repo.findUnique({ where: { id } });
  if (!repo) notFound();

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) notFound();

  const repoStatus = repo.lastSyncedAt ? "synced" : repo.lastSyncedCursor ? "syncing" : "pending";

  const [issues, openCount, closedCount, topBranches] = await Promise.all([
    prisma.issue.findMany({
      where: { repoId: id, state },
      orderBy: { updatedAt: "desc" },
      select: { number: true, title: true, authorLogin: true, labels: true, commentCount: true, updatedAt: true },
    }),
    prisma.issue.count({ where: { repoId: id, state: "open" } }),
    prisma.issue.count({ where: { repoId: id, state: "closed" } }),
    prisma.branch.findMany({
      where: { repoId: id },
      orderBy: { significanceScore: "desc" },
      take: 4,
      select: { createdAt: true, mergedAt: true, colorIndex: true },
    }),
  ]);

  return (
    <RepoShell repo={repo} status={repoStatus} lastSyncError={repo.lastSyncError} topBranches={topBranches} activeTab="issues">
      <div className="mx-auto max-w-[900px] px-4 py-8 sm:px-6 md:px-8">
        <div className="mb-4 flex gap-1">
          <Link
            href={`/repos/${id}/issues`}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              state === "open" ? "bg-accent-soft text-accent-ink dark:text-accent" : "text-muted hover:text-foreground"
            }`}
          >
            {openCount} Open
          </Link>
          <Link
            href={`/repos/${id}/issues?state=closed`}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              state === "closed" ? "bg-accent-soft text-accent-ink dark:text-accent" : "text-muted hover:text-foreground"
            }`}
          >
            {closedCount} Closed
          </Link>
        </div>

        {issues.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-surface p-8 text-center text-sm text-muted">
            No {state} issues.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {issues.map((issue) => (
              <li key={issue.number} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-medium text-foreground">{issue.title}</span>
                    <span className="font-mono text-xs text-muted-faint">#{issue.number}</span>
                    {issue.labels.map((label) => (
                      <span
                        key={label}
                        className="rounded-full bg-surface-sunken px-2 py-0.5 text-[10px] font-medium text-muted"
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-faint">
                    {issue.authorLogin ?? "unknown"} &middot; updated {relativeTime(issue.updatedAt)}
                    {issue.commentCount > 0 &&
                      ` · ${issue.commentCount} comment${issue.commentCount === 1 ? "" : "s"}`}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </RepoShell>
  );
}
