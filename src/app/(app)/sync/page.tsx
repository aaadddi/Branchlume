import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { getSyncedReposForUser } from "@/lib/repos";
import { syncRepo, submitRepo } from "@/lib/repo-actions";
import { SyncRepoBrowser } from "@/components/sync-repo-browser";

export default async function SyncPage() {
  const session = await auth();
  if (!session?.user) redirect("/");

  const repos = await getSyncedReposForUser(session.user.id);
  // Archived repos are deliberately left out — showing them as "Synced"
  // (a disabled label) would make clicking "Sync" on one to bring it back
  // (see addRepoForUser's unarchive-on-resync) unreachable from this page.
  const syncedKeys = repos.filter((r) => !r.archivedAt).map((r) => `${r.owner}/${r.name}`);

  return (
    <div className="p-6 sm:p-10">
      <div className="mx-auto max-w-2xl">
        <h1 className="text-2xl font-semibold text-foreground">Sync a repository</h1>
        <p className="mt-1 text-sm text-muted-faint">
          Pick from your GitHub repos or paste a link to any public one.
        </p>
      </div>
      <div className="mt-6">
        <SyncRepoBrowser syncedKeys={syncedKeys} syncAction={syncRepo} manualAction={submitRepo} />
      </div>
    </div>
  );
}
