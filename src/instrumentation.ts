/**
 * Runs once when a new Next.js server instance starts, before it accepts
 * any requests — the one hook that lets a missing required env var refuse
 * to boot instead of failing confusingly on whichever request happens to
 * hit it first. See lib/env-check.ts for what's actually required and why.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertRequiredEnv } = await import("@/lib/env-check");
    assertRequiredEnv();
  }
}
