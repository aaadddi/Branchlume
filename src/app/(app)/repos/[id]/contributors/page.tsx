import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { RepoShell } from "@/components/repo-shell";
import { relativeTime } from "@/lib/format";
import { repoIconColor } from "@/lib/repo-color";

export default async function ContributorsPage({ params }: PageProps<"/repos/[id]/contributors">) {
  const { id } = await params;
  const repo = await prisma.repo.findUnique({ where: { id } });
  if (!repo) notFound();

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) notFound();

  const status = repo.lastSyncedAt ? "synced" : repo.lastSyncedCursor ? "syncing" : "pending";

  const [rows, authors, topBranches] = await Promise.all([
    prisma.event.groupBy({
      by: ["authorLogin"],
      where: { repoId: id, type: { in: ["commit", "merge"] }, authorLogin: { not: null } },
      _count: { _all: true },
      _min: { timestamp: true },
      _max: { timestamp: true },
    }),
    prisma.author.findMany({ where: { repoId: id }, select: { login: true, name: true } }),
    prisma.branch.findMany({
      where: { repoId: id },
      orderBy: { significanceScore: "desc" },
      take: 4,
      select: { createdAt: true, mergedAt: true, colorIndex: true },
    }),
  ]);

  const nameByLogin = new Map(authors.map((a) => [a.login, a.name]));
  const contributors = rows
    .map((r) => ({
      login: r.authorLogin as string,
      name: nameByLogin.get(r.authorLogin as string) ?? null,
      commitCount: r._count._all,
      firstContribution: r._min.timestamp as Date,
      lastContribution: r._max.timestamp as Date,
    }))
    .sort((a, b) => b.commitCount - a.commitCount);

  return (
    <RepoShell repo={repo} status={status} lastSyncError={repo.lastSyncError} topBranches={topBranches} activeTab="contributors">
      <div className="mx-auto max-w-[900px] px-4 py-8 sm:px-6 md:px-8">
        {contributors.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-surface p-8 text-center text-sm text-muted">
            No contributors yet.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {contributors.map((c) => (
              <li key={c.login}>
                <Link
                  href={`/repos/${id}/contributors/${encodeURIComponent(c.login)}`}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-surface-sunken"
                >
                  <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                    style={{ backgroundColor: repoIconColor(c.login) }}
                  >
                    {c.login.slice(0, 2).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-foreground">{c.name ?? c.login}</div>
                    <div className="truncate text-xs text-muted-faint">
                      {c.login} &middot; first {relativeTime(c.firstContribution)} &middot; last{" "}
                      {relativeTime(c.lastContribution)}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-sm font-semibold text-foreground">{c.commitCount}</div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-faint">commits</div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </RepoShell>
  );
}
