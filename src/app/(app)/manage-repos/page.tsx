import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import {
  getSyncedReposForUser,
  archiveRepoForUser,
  unarchiveRepoForUser,
  deleteRepoForUser,
  setRepoAiEnabled,
} from "@/lib/repos";
import { ManageRepoRow } from "@/components/manage-repo-row";

// Refreshes both this page and the sidebar (which lives in the shared
// (app) layout, hence "layout" scope — same convention as repo-actions.ts).
function revalidateManageRepos() {
  revalidatePath("/manage-repos");
  revalidatePath("/dashboard", "layout");
}

async function archiveAction(repoId: string, userId: string) {
  "use server";
  const session = await auth();
  if (!session?.user || session.user.id !== userId) return;
  await archiveRepoForUser(userId, repoId);
  revalidateManageRepos();
}

async function unarchiveAction(repoId: string, userId: string) {
  "use server";
  const session = await auth();
  if (!session?.user || session.user.id !== userId) return;
  await unarchiveRepoForUser(userId, repoId);
  revalidateManageRepos();
}

async function deleteAction(repoId: string, userId: string) {
  "use server";
  const session = await auth();
  if (!session?.user || session.user.id !== userId) return;
  await deleteRepoForUser(userId, repoId);
  revalidateManageRepos();
}

async function setAiEnabledAction(repoId: string, userId: string, enabled: boolean) {
  "use server";
  const session = await auth();
  if (!session?.user || session.user.id !== userId) return;
  await setRepoAiEnabled(userId, repoId, enabled);
  revalidateManageRepos();
}

export default async function ManageRepos() {
  const session = await auth();
  if (!session?.user) redirect("/");
  const userId = session.user.id;

  const repos = await getSyncedReposForUser(userId);
  const active = repos.filter((r) => !r.archivedAt);
  const archived = repos.filter((r) => r.archivedAt);

  return (
    <div className="mx-auto w-full max-w-2xl p-6 sm:p-10">
      <h1 className="text-lg font-semibold">Manage repos</h1>
      <p className="mt-1 text-sm text-muted">
        Archive a repo to stop syncing it without losing its data, or delete it to remove everything.
      </p>

      {repos.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-faint">
          Nothing synced yet.
        </p>
      ) : (
        <>
          <section className="mt-6 rounded-xl border border-border bg-surface px-5">
            <h2 className="pt-4 text-xs font-semibold uppercase tracking-widest text-muted-faint">Active</h2>
            {active.length === 0 ? (
              <p className="py-4 text-sm text-muted-faint">No active repos.</p>
            ) : (
              active.map((r) => (
                <ManageRepoRow
                  key={r.repoId}
                  repo={r}
                  archiveAction={archiveAction.bind(null, r.repoId, userId)}
                  unarchiveAction={unarchiveAction.bind(null, r.repoId, userId)}
                  deleteAction={deleteAction.bind(null, r.repoId, userId)}
                  setAiEnabledAction={setAiEnabledAction.bind(null, r.repoId, userId)}
                />
              ))
            )}
          </section>

          {archived.length > 0 && (
            <section className="mt-4 rounded-xl border border-border bg-surface px-5">
              <h2 className="pt-4 text-xs font-semibold uppercase tracking-widest text-muted-faint">Archived</h2>
              {archived.map((r) => (
                <ManageRepoRow
                  key={r.repoId}
                  repo={r}
                  archiveAction={archiveAction.bind(null, r.repoId, userId)}
                  unarchiveAction={unarchiveAction.bind(null, r.repoId, userId)}
                  deleteAction={deleteAction.bind(null, r.repoId, userId)}
                  setAiEnabledAction={setAiEnabledAction.bind(null, r.repoId, userId)}
                />
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
