import { revalidatePath } from "next/cache";
import { auth, signOut } from "@/auth";
import { addRepoForUser, getSyncedReposForUser, parseRepoInput, type SyncActionResult } from "@/lib/repos";
import { AppSidebar } from "@/components/app-sidebar/sidebar";

// Both actions live here rather than on a single page — the sidebar (and
// its synced-repo list) is shared across every route in this layout, not
// just one page, so revalidating "layout" is what actually refreshes it.
async function syncRepo(owner: string, name: string, isPrivate: boolean, installationId?: string): Promise<SyncActionResult> {
  "use server";
  const session = await auth();
  if (!session?.user) return { ok: false, error: "unauthenticated" };
  const result = await addRepoForUser(session.user.id, owner, name, isPrivate, installationId);
  if (result.ok) revalidatePath("/dashboard", "layout");
  return result;
}

async function submitRepo(_prevState: SyncActionResult | null, formData: FormData): Promise<SyncActionResult> {
  "use server";
  const session = await auth();
  if (!session?.user) return { ok: false, error: "unauthenticated" };
  const input = formData.get("url") as string;
  const parsed = parseRepoInput(input);
  if (!parsed) return { ok: false, error: "invalid_input" };
  // Best-effort guess for a repo pasted by name rather than picked from the
  // user's own list — if it's actually private and they lack access, the
  // sync job will simply fail rather than silently mis-tagging visibility.
  const result = await addRepoForUser(session.user.id, parsed.owner, parsed.name, false);
  if (result.ok) revalidatePath("/dashboard", "layout");
  return result;
}

async function signOutAction() {
  "use server";
  await signOut({ redirectTo: "/" });
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  // No hard redirect here — /repos/[id] lives under this layout too, so the
  // sidebar stays mounted (only the content pane swaps) when a signed-in
  // user clicks between repos, but that same route is also how anonymous
  // visitors browse a public repo with no account at all. Home and Settings
  // are the ones that actually require a session, and each redirects for
  // itself.
  const repos = session?.user ? await getSyncedReposForUser(session.user.id) : [];

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      <AppSidebar
        user={session?.user ? { name: session.user.name, email: session.user.email, image: session.user.image } : null}
        repos={repos}
        syncAction={syncRepo}
        manualAction={submitRepo}
        signOutAction={signOutAction}
      />
      <main className="flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
