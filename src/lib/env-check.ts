const REQUIRED_ENV_VARS = ["DATABASE_URL", "REDIS_URL", "AUTH_SECRET", "AUTH_GITHUB_ID", "AUTH_GITHUB_SECRET"] as const;

/**
 * GITHUB_APP_* is deliberately excluded — it's a genuinely optional,
 * supported "public repos only" mode (see .env.sample and
 * isGithubAppConfigured() in lib/github-app.ts), not a misconfiguration.
 * These five have no such degraded mode: nothing works without them, so
 * failing loudly at boot beats failing confusingly on the first request
 * or job. No imports here on purpose — this needs to be safe to load from
 * both the Next.js app (@/ alias) and the standalone worker script
 * (relative import, plain `node`, no path-alias resolution).
 */
export function assertRequiredEnv(): void {
  const missing = REQUIRED_ENV_VARS.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variable(s): ${missing.join(", ")}. See .env.sample.`);
  }
}
