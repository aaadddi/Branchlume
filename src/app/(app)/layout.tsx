import { cookies } from "next/headers";
import { auth, signOut } from "@/auth";
import { getSyncedReposForUser } from "@/lib/repos";
import { AppSidebar } from "@/components/app-sidebar/sidebar";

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
  const cookieStore = await cookies();
  const initialCollapsed = cookieStore.get("sidebar-collapsed")?.value === "1";

  return (
    <div className="flex h-screen gap-3 overflow-hidden bg-background p-3 text-foreground">
      <AppSidebar
        user={session?.user ? { name: session.user.name, email: session.user.email, image: session.user.image } : null}
        repos={repos}
        initialCollapsed={initialCollapsed}
        signOutAction={signOutAction}
      />
      <main className="flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
