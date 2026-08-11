import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getUserGithubToken, fetchUserGithubRepos } from "@/lib/user-github";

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
    const repos = await fetchUserGithubRepos(token);
    return NextResponse.json({ repos });
  } catch (err) {
    console.error("[api/me/repos] fetchUserGithubRepos failed:", err);
    return NextResponse.json({ error: "github-fetch-failed" }, { status: 502 });
  }
}
