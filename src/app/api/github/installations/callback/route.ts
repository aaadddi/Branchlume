import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { exchangeOAuthCode, getInstallation, upsertInstallationRecord } from "@/lib/github-app";

/**
 * Where GitHub redirects the browser after a user installs (or updates) the
 * App — both the Setup URL and the OAuth-during-installation `code` land
 * here in one request, since both are configured to the same URL. Query
 * params: installation_id, setup_action ("install" | "update"), code.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const installationId = url.searchParams.get("installation_id");
  const code = url.searchParams.get("code");

  const session = await auth();
  if (!session?.user) {
    // `code` is single-use and short-lived — there's no safe way to carry it
    // through a sign-in redirect and resume. The Settings page only ever
    // links here while signed in, so this should be rare in practice.
    return new NextResponse(
      "The GitHub App is installed, but you weren't signed in to Branchlume to finish connecting it. Sign in, then click Connect private repos again from Settings.",
      { status: 200 }
    );
  }

  if (installationId) {
    // Best-effort — the `installation` webhook also upserts this record, so
    // a failure here (e.g. a slow API response) isn't fatal to the flow.
    try {
      const installation = await getInstallation(installationId);
      await upsertInstallationRecord(installation);
    } catch (err) {
      console.error("[github/installations/callback] failed to fetch installation details:", err);
    }
  }

  if (code) {
    const tokens = await exchangeOAuthCode(code);
    await prisma.githubAppUserAuth.upsert({
      where: { userId: session.user.id },
      create: {
        userId: session.user.id,
        accessToken: tokens.token,
        refreshToken: tokens.refreshToken,
        expiresAt: new Date(tokens.expiresAt),
        refreshTokenExpiresAt: new Date(tokens.refreshTokenExpiresAt),
      },
      update: {
        accessToken: tokens.token,
        refreshToken: tokens.refreshToken,
        expiresAt: new Date(tokens.expiresAt),
        refreshTokenExpiresAt: new Date(tokens.refreshTokenExpiresAt),
      },
    });
  }

  return NextResponse.redirect(new URL("/dashboard", request.url));
}
