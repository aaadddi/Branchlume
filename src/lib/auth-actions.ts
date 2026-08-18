"use server";

import { signIn } from "@/auth";

/**
 * Not straight to /dashboard — this hands off to /api/github/connect, which
 * chains in the GitHub App install/authorize screen (if not already
 * connected) before landing on the dashboard, so picking private repos
 * happens as part of one continuous sign-in flow rather than a separate
 * trip through Settings afterward. Shared by every "sign in with GitHub"
 * entry point so they can't drift out of sync with each other again.
 */
export async function connectGitHub() {
  await signIn("github", { redirectTo: "/api/github/connect" });
}
