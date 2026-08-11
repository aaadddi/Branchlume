import Link from "next/link";
import { auth, signIn, signOut } from "@/auth";
import { ThemeToggle } from "@/components/theme-toggle";

export async function Navbar() {
  const session = await auth();

  return (
    <nav className="flex items-center justify-between px-4 py-4 sm:px-6 text-sm">
      <Link href="/" className="flex items-center gap-2 font-semibold">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent/15 font-mono text-xs text-accent-ink dark:text-accent">
          &lt;/&gt;
        </span>
        Branchlume
      </Link>

      <div className="flex items-center gap-1 rounded-full border border-border bg-surface p-1 shadow-card">
        {session?.user ? (
          <>
            <Link
              href="/dashboard"
              className="rounded-full bg-surface-sunken px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent/15 hover:text-accent-ink dark:hover:text-accent"
            >
              Dashboard
            </Link>
            <div className="flex items-center gap-1.5 rounded-full py-1 pl-2 pr-1 text-xs text-muted">
              {session.user.image ? (
                // eslint-disable-next-line @next/next/no-img-element -- GitHub avatar, external host
                <img src={session.user.image} alt="" className="h-6 w-6 rounded-full" />
              ) : (
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent text-[10px] font-semibold text-white">
                  {(session.user.name ?? session.user.email ?? "?").slice(0, 2).toUpperCase()}
                </span>
              )}
              <span className="hidden max-w-[9rem] truncate sm:inline">{session.user.name ?? session.user.email}</span>
            </div>
            <form action={async () => { "use server"; await signOut({ redirectTo: "/" }); }}>
              <button
                aria-label="Sign out"
                title="Sign out"
                className="flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-surface-sunken hover:text-foreground"
              >
                &#9211;
              </button>
            </form>
          </>
        ) : (
          <form action={async () => { "use server"; await signIn("github", { redirectTo: "/dashboard" }); }}>
            <button className="rounded-full bg-foreground px-3.5 py-1.5 text-xs font-medium text-background">
              Connect GitHub
            </button>
          </form>
        )}
        <div className="mx-0.5 h-5 w-px bg-border" />
        <ThemeToggle />
      </div>
    </nav>
  );
}
