import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getUserAuthorizationUrl, isGithubAppConfigured } from "@/lib/github-app";

/**
 * Where sign-in redirects to right after the OAuth App login completes —
 * the seam that turns "sign in" and "connect private repos" into one
 * continuous flow (the way Vercel's "Add New Project" sends you straight
 * into GitHub's install screen) instead of leaving the GitHub App install
 * as a separate trip through Settings.
 */
export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.redirect(new URL("/", request.url));

  if (isGithubAppConfigured()) {
    const connection = await prisma.githubAppUserAuth.findUnique({ where: { userId: session.user.id } });
    if (!connection) {
      // getUserAuthorizationUrl, not getInstallationUrl: the latter dead-ends
      // on GitHub's own settings page with no way back whenever the app
      // happens to already be installed on this account — see its doc
      // comment in lib/github-app.ts for the full story. This is what a
      // first-time "connect" actually needs.
      const authUrl = await getUserAuthorizationUrl(new URL("/api/github/installations/callback", request.url).toString());
      return NextResponse.redirect(authUrl);
    }
  }

  return NextResponse.redirect(new URL("/dashboard", request.url));
}
