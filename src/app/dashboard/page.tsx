import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { addRepoForUser, getSyncedReposForUser, parseRepoInput } from "@/lib/repos";
import { getTopBranchesByRepo, getRecentDailyBucketsByRepo } from "@/lib/repo-cards";
import { RepoCard } from "@/components/repo-card";
import { StatusPill } from "@/components/status-pill";
import { SyncRepoPanel } from "@/components/sync-repo-panel";
import { RepoSyncStatus } from "@/components/repo-sync-status";

// Neither action redirects to the repo page anymore — the repo isn't synced
// yet at this point, so the user stays on the dashboard and watches the new
// card poll itself from "pending"/"syncing" to a View link.
async function syncRepo(owner: string, name: string, isPrivate: boolean) {
  "use server";
  const session = await auth();
  if (!session?.user) return;
  await addRepoForUser(session.user.id, owner, name, isPrivate);
  revalidatePath("/dashboard");
}

async function submitRepo(formData: FormData) {
  "use server";
  const session = await auth();
  if (!session?.user) return;
  const input = formData.get("url") as string;
  const parsed = parseRepoInput(input);
  if (!parsed) return;
  // Best-effort guess for a repo pasted by name rather than picked from the
  // user's own list — if it's actually private and they lack access, the
  // sync job will simply fail rather than silently mis-tagging visibility.
  await addRepoForUser(session.user.id, parsed.owner, parsed.name, false);
  revalidatePath("/dashboard");
}

export default async function Dashboard() {
  const session = await auth();
  if (!session?.user) redirect("/");

  const repos = await getSyncedReposForUser(session.user.id);
  const repoIds = repos.map((r) => r.repoId);
  const [branchMap, sparkMap] = await Promise.all([
    getTopBranchesByRepo(repoIds),
    getRecentDailyBucketsByRepo(repoIds),
  ]);

  const syncedCount = repos.filter((r) => r.status === "synced").length;
  const needsAttention = repos.filter((r) => r.status === "pending" || r.status === "syncing").slice(0, 3);
  const syncedKeys = repos.map((r) => `${r.owner}/${r.name}`);
  const firstName = (session.user.name ?? "there").split(" ")[0];

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 md:px-8 lg:max-w-4xl 2xl:max-w-5xl">
      <section className="relative mb-8 overflow-hidden rounded-3xl border border-border bg-surface px-5 py-8 shadow-card sm:px-8 sm:py-10 md:px-10">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute -right-16 -top-20 h-64 w-64 rounded-full bg-accent/25 blur-3xl" />
          <div className="absolute right-10 top-16 h-48 w-48 rounded-full bg-[var(--branch-blue)]/20 blur-3xl" />
        </div>
        <div className="relative flex flex-wrap items-start justify-between gap-6">
          <div>
            <p className="font-mono text-xs font-semibold uppercase tracking-widest text-muted-faint">
              Your dashboard
            </p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
              Hi, {firstName}
            </h1>
            <p className="mt-2 max-w-md text-sm text-muted">
              {syncedCount > 0
                ? `${syncedCount} repo${syncedCount === 1 ? "" : "s"} synced. Pick one up below, or sync another.`
                : "Nothing synced yet — hit Sync a repo to start tracking one."}
            </p>
          </div>

          {needsAttention.length > 0 && (
            <div className="w-full max-w-xs rounded-2xl border border-border bg-surface p-3 shadow-card">
              <div className="mb-2 px-1 text-xs font-semibold text-muted">Needs a look</div>
              <div className="flex flex-col gap-1">
                {needsAttention.map((r) => (
                  <div key={`${r.owner}/${r.name}`} className="flex items-center justify-between gap-3 rounded-lg px-1.5 py-1">
                    <span className="truncate text-xs font-medium">
                      {r.owner}/{r.name}
                    </span>
                    <StatusPill status={r.status} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      <SyncRepoPanel syncedKeys={syncedKeys} syncAction={syncRepo} manualAction={submitRepo} />

      <div className="flex flex-col gap-2">
        {repos.map((r) => (
          <RepoCard
            key={`${r.owner}/${r.name}`}
            href={r.status === "synced" ? `/repos/${r.repoId}` : undefined}
            owner={r.owner}
            name={r.name}
            isPrivate={r.isPrivate}
            branches={branchMap.get(r.repoId)}
            sparkline={sparkMap.get(r.repoId)}
            right={<RepoSyncStatus repoId={r.repoId} initialStatus={r.status} />}
          />
        ))}
        {repos.length === 0 && (
          <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-faint">
            Nothing synced yet.
          </p>
        )}
      </div>
    </div>
  );
}
