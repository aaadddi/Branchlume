import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getUserGithubToken, fetchUserGithubRepos, fetchUserInstallationRepos } from "@/lib/user-github";

/** Fetches the signed-in user's GitHub repos on demand — only called when the dashboard's sync picker is opened, never on page load. */
export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const token = await getUserGithubToken(session.user.id);
  if (!token) {
    return NextResponse.json({ error: "no-github-token" }, { status: 400 });
  }

  try {
    const [publicRepos, installationRepos] = await Promise.all([
      fetchUserGithubRepos(token),
      // Separately sourced from a GitHub App installation, if the user has
      // connected one — the only path that ever includes private repos,
      // since the OAuth login token above has no `repo` scope. Resolves to
      // [] with no error if nothing's connected yet.
      fetchUserInstallationRepos(session.user.id),
    ]);

    // Installation-sourced entries win on overlap — they carry
    // installationId, which is what lets resolveSyncToken use the
    // correctly-scoped token instead of falling back to this user's OAuth
    // token (which can't read a private repo at all).
    const merged = new Map(publicRepos.map((r) => [`${r.owner}/${r.name}`, r]));
    for (const r of installationRepos) merged.set(`${r.owner}/${r.name}`, r);

    return NextResponse.json({ repos: [...merged.values()] });
  } catch (err) {
    console.error("[api/me/repos] fetching repos failed:", err);
    return NextResponse.json({ error: "github-fetch-failed" }, { status: 502 });
  }
}
