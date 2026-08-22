import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getInstallationUrl, getUserAuthorizationUrl, isGithubAppConfigured } from "@/lib/github-app";
import { ThemeToggle } from "@/components/theme-toggle";

export default async function Settings() {
  const session = await auth();
  if (!session?.user) redirect("/");

  const appConfigured = isGithubAppConfigured();
  const connection = appConfigured
    ? await prisma.githubAppUserAuth.findUnique({ where: { userId: session.user.id } })
    : null;
  // Two different GitHub URLs behind what looks like one button — see
  // getUserAuthorizationUrl's doc comment in lib/github-app.ts. Connected
  // already -> getInstallationUrl, GitHub's own installation-management
  // settings page, correct for "add/remove repos". Not connected yet ->
  // the OAuth authorize URL, which is the one guaranteed to redirect back
  // here instead of stranding the user on GitHub's site.
  //
  // No `request` object in a Server Component, so the origin comes from
  // next/headers instead — same per-request `host` header auth.ts's
  // trustHost comment already relies on, safe for the same reason (only
  // ever reached through the platform's own proxy).
  let actionUrl: string | null = null;
  if (appConfigured) {
    if (connection) {
      actionUrl = await getInstallationUrl();
    } else {
      const h = await headers();
      const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
      actionUrl = await getUserAuthorizationUrl(new URL("/api/github/installations/callback", origin).toString());
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl p-6 sm:p-10">
      <h1 className="mb-6 text-lg font-semibold">Settings</h1>

      <section className="mb-4 rounded-xl border border-border bg-surface p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold">Appearance</h2>
            <p className="mt-1 text-sm text-muted">Switch between light and dark theme.</p>
          </div>
          <ThemeToggle />
        </div>
      </section>

      <section className="rounded-xl border border-border bg-surface p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold">Private repos</h2>
            <p className="mt-1 text-sm text-muted">
              {appConfigured
                ? "Sign-in already offers to connect the Branchlume GitHub App for private repos and org repos — come back here to add more repos later, or reconnect if you skipped it."
                : "The Branchlume GitHub App isn't configured in this environment yet, so only public repos are available."}
            </p>
          </div>
        </div>

        {appConfigured && (
          <div className="mt-4 flex items-center gap-3">
            {connection && (
              <span
                className="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium"
                style={{ backgroundColor: "var(--success-soft)", color: "var(--success)" }}
              >
                Connected
              </span>
            )}
            <a
              href={actionUrl!}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink"
            >
              {connection ? "Manage installation" : "Connect private repos"}
            </a>
          </div>
        )}
      </section>
    </div>
  );
}
