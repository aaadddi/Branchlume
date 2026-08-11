import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";
import { prisma } from "@/lib/prisma";
import { RepoCard } from "@/components/repo-card";
import { StatusPill, type SyncStatus } from "@/components/status-pill";
import { getTopBranchesByRepo, getRecentDailyBucketsByRepo } from "@/lib/repo-cards";

function syncStatus(repo: { lastSyncedAt: Date | null; lastSyncedCursor: string | null }): SyncStatus {
  return repo.lastSyncedAt ? "synced" : repo.lastSyncedCursor ? "syncing" : "pending";
}

export default async function Home() {
  const session = await auth();
  // Signed-in visitors land on their dashboard, not the marketing page —
  // "/" is the logged-out front door only.
  if (session?.user) redirect("/dashboard");

  const repos = await prisma.repo.findMany({ where: { featured: true }, orderBy: { createdAt: "desc" } });
  const repoIds = repos.map((r) => r.id);
  const [branchMap, sparkMap] = await Promise.all([
    getTopBranchesByRepo(repoIds),
    getRecentDailyBucketsByRepo(repoIds),
  ]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 md:px-8 lg:max-w-4xl 2xl:max-w-5xl">
      <section className="relative mb-10 overflow-hidden rounded-3xl border border-border bg-surface px-5 py-10 shadow-card sm:px-8 sm:py-12 md:px-12 md:py-14">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute -right-16 -top-24 h-72 w-72 rounded-full bg-accent/25 blur-3xl" />
          <div className="absolute right-16 top-6 h-56 w-56 rounded-full bg-[var(--branch-blue)]/20 blur-3xl" />
          <div className="absolute right-0 top-36 h-52 w-52 rounded-full bg-[var(--branch-violet)]/20 blur-3xl" />
        </div>
        <div className="relative max-w-xl">
          <p className="font-mono text-xs font-semibold uppercase tracking-widest text-accent-ink dark:text-accent">
            Git history, mapped
          </p>
          <h1 className="mt-3 text-4xl font-bold tracking-tight sm:text-5xl">Every repo has a shape.</h1>
          <p className="mt-4 text-base text-muted">
            Browse any public GitHub repo&rsquo;s commit and branch history as a zoomable timeline &mdash; drag to
            zoom, click a branch to open it.
          </p>
          <div className="mt-7 flex items-center gap-3">
            <form action={async () => { "use server"; await signIn("github", { redirectTo: "/dashboard" }); }}>
              <button className="rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background">
                Connect GitHub
              </button>
            </form>
            <span className="text-xs text-muted-faint">or browse a featured repo below</span>
          </div>
        </div>
      </section>

      <h2 className="mb-3 font-mono text-xs font-medium uppercase tracking-wide text-muted">Featured repos</h2>
      <div className="flex flex-col gap-2">
        {repos.map((r) => (
          <RepoCard
            key={r.id}
            href={`/repos/${r.id}`}
            owner={r.owner}
            name={r.name}
            branches={branchMap.get(r.id)}
            sparkline={sparkMap.get(r.id)}
            right={<StatusPill status={syncStatus(r)} />}
          />
        ))}
        {repos.length === 0 && (
          <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-faint">
            No featured repos yet.
          </p>
        )}
      </div>
    </div>
  );
}
