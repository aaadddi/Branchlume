import { App, Octokit } from "octokit";
// Relative + explicit .ts extension, not the @/ alias — this file is a
// dependency of resolveSyncToken (user-github.ts), which the standalone
// worker script imports under plain `node`, not Next's bundler. Node's
// native TS execution strips types but doesn't resolve tsconfig `paths`,
// so an @/ import here would resolve fine in Next.js and fail at runtime
// in the worker. See README's "Notes / known trade-offs". Webhook dispatch
// (lib/github-webhooks.ts) needs lib/repos.ts, which is NOT worker-safe
// (it's Next-only, uses @/ aliases) — kept out of this file on purpose so
// the worker's import graph never reaches it.
import { prisma } from "./prisma.ts";

function createGithubApp() {
  return new App({
    appId: process.env.GITHUB_APP_ID ?? "",
    // .env stores the PEM with literal "\n" (multiline values don't survive
    // most .env loaders/shells cleanly) — unescape back to real newlines.
    privateKey: (process.env.GITHUB_APP_PRIVATE_KEY ?? "").replace(/\\n/g, "\n"),
    webhooks: { secret: process.env.GITHUB_APP_WEBHOOK_SECRET ?? "" },
    oauth: {
      clientId: process.env.GITHUB_APP_CLIENT_ID ?? "",
      clientSecret: process.env.GITHUB_APP_CLIENT_SECRET ?? "",
    },
  });
}

/** Whether a GitHub App has actually been set up (see .env.sample) — false in any environment that's only using the OAuth login App for public repos. */
export function isGithubAppConfigured(): boolean {
  return Boolean(process.env.GITHUB_APP_ID);
}

// Same globalThis-cache-across-HMR-reloads pattern as lib/prisma.ts,
// lib/redis.ts, lib/queue.ts. Doubles as the installation-access-token
// cache's lifetime — @octokit/auth-app caches those in-process for 59
// minutes, so keeping one App instance alive across requests/dev-reloads
// meaningfully cuts down on redundant token exchanges.
//
// Built lazily (not at module scope) because `new App()` throws synchronously
// when GITHUB_APP_ID is unset — and this module is imported by user-github.ts,
// which the public-repo-only OAuth path (no GitHub App required) also needs.
// Eagerly constructing it here used to take down every route that imports
// user-github.ts whenever the GitHub App wasn't configured.
const globalForGithubApp = globalThis as unknown as { githubApp: App | undefined };
export function getGithubApp(): App {
  const app = globalForGithubApp.githubApp ?? createGithubApp();
  if (process.env.NODE_ENV !== "production") globalForGithubApp.githubApp = app;
  return app;
}

/** A bearer token scoped to exactly this installation's granted repos — plugs straight into the existing getOctokit(token) in lib/github-sync.ts. */
export async function getInstallationToken(installationId: string): Promise<string> {
  try {
    const auth = (await getGithubApp().octokit.auth({
      type: "installation",
      installationId: Number(installationId),
    })) as { token: string };
    return auth.token;
  } catch (err) {
    // A 404 here means the installation itself is gone (app uninstalled,
    // suspended, or the ID is otherwise dead) — normally self-healed by the
    // installation.deleted/suspend webhook (see github-webhooks.ts), but if
    // that specific delivery was ever missed, resolveSyncToken would
    // otherwise keep calling this forever: the resync-scan worker retries
    // every tick, indefinitely, against an installation that can never
    // succeed. React to it here directly instead of only reactively through
    // webhooks, so one failed sync clears it for good rather than repeating.
    if (err && typeof err === "object" && "status" in err && err.status === 404) {
      await markInstallationGone(installationId);
      throw new Error(
        `GitHub App installation ${installationId} no longer exists — cleared from every repo it was attached to (self-healed, was not caught by a webhook)`
      );
    }
    throw err;
  }
}

/** Shared by the reactive 404 check above and the installation.deleted/suspend webhook handler — same two writes either way. */
export async function markInstallationGone(installationId: string) {
  await prisma.githubAppInstallation
    .update({ where: { installationId }, data: { suspendedAt: new Date() } })
    .catch(() => {}); // registry row may not exist if the callback never ran for this install
  await releaseInstallation(installationId);
}

type UserOAuthTokens = {
  token: string;
  refreshToken: string;
  expiresAt: string;
  refreshTokenExpiresAt: string;
};

/** Exchanges the one-time `code` from the installation callback for the signed-in user's GitHub App user-to-server token. */
export async function exchangeOAuthCode(code: string): Promise<UserOAuthTokens> {
  const { authentication } = await getGithubApp().oauth.createToken({ code });
  return authentication as unknown as UserOAuthTokens;
}

/** Access tokens last ~8h; call this once expiresAt has passed. Throws if the refresh token itself has also expired (~6mo) — caller should treat that as "user needs to reconnect." */
export async function refreshUserOAuthToken(refreshToken: string): Promise<UserOAuthTokens> {
  const { authentication } = await getGithubApp().oauth.refreshToken({ refreshToken });
  return authentication as unknown as UserOAuthTokens;
}

/** Every installation (personal or org) this specific user can see — the correct source of truth for org membership, straight from GitHub rather than tracked ourselves. */
export async function listUserInstallations(userAccessToken: string) {
  const octokit = new Octokit({ auth: userAccessToken });
  const { data } = await octokit.rest.apps.listInstallationsForAuthenticatedUser({ per_page: 100 });
  return data.installations;
}

/** Every repo a specific installation was granted access to, that this user can also see. */
export async function listInstallationRepos(userAccessToken: string, installationId: string) {
  const octokit = new Octokit({ auth: userAccessToken });
  // The paginate plugin already unwraps this endpoint's `{repositories: [...]}`
  // envelope, so each page's response.data is the flat repo array directly.
  type InstallationRepo = Awaited<ReturnType<typeof octokit.rest.apps.listInstallationReposForAuthenticatedUser>>["data"]["repositories"][number];
  const repos: InstallationRepo[] = [];
  for await (const response of octokit.paginate.iterator(octokit.rest.apps.listInstallationReposForAuthenticatedUser, {
    installation_id: Number(installationId),
    per_page: 100,
  })) {
    repos.push(...response.data);
  }
  return repos;
}

/**
 * The public "install this app" URL — fetched once (via GET /app) and cached
 * for the process lifetime by the SDK itself.
 *
 * Only correct for a user who is *managing* an installation they already
 * have (Settings' "Manage installation" link): GitHub's own behavior for
 * `/installations/new` differs by whether the app is already installed on
 * the visitor's account. Not installed yet -> the normal install-then-
 * redirect-back flow. Already installed -> GitHub sends them straight to
 * `github.com/settings/installations/{id}` instead, with no redirect back to
 * us at all — there's nothing left for this URL to "install". That silent
 * fork is exactly what stranded first-time sign-ins whenever the app
 * happened to already be on their GitHub account (e.g. installed in an
 * earlier attempt, or on a repo they manage) but our DB had no record of it
 * yet. Use getUserAuthorizationUrl for that "just connected" case instead —
 * it always completes the round trip.
 */
export async function getInstallationUrl(): Promise<string> {
  return getGithubApp().getInstallationUrl();
}

/**
 * The GitHub App's own OAuth "authorize" URL — what actually belongs behind
 * a first-time "Connect private repos" / sign-in button, as opposed to
 * getInstallationUrl above. Unlike that URL, this one always ends with
 * GitHub redirecting back to `redirectUrl` with a `code` — whether the app
 * was already installed on the visitor's account or not — because it's an
 * OAuth authorization request, not an installation request. If the app
 * isn't installed yet, GitHub folds the install prompt into this same flow
 * before redirecting back.
 */
export async function getUserAuthorizationUrl(redirectUrl: string): Promise<string> {
  const { url } = getGithubApp().oauth.getWebFlowAuthorizationUrl({ redirectUrl });
  return url;
}

/** App-level (JWT) lookup of an installation's own details — the setup callback only gets an installation_id, not the account info that comes with it. */
export async function getInstallation(installationId: string) {
  const { data } = await getGithubApp().octokit.request("GET /app/installations/{installation_id}", {
    installation_id: Number(installationId),
  });
  return data;
}

/** Shared by the installation-callback route and the `installation` webhook — both learn about installations the same way. */
export async function upsertInstallationRecord(installation: {
  id: number;
  // GitHub's own type is a union that also includes an Enterprise-account
  // shape (no login/type) — accept anything and check for the fields we
  // actually need rather than fighting that union.
  account?: unknown;
}) {
  const account = installation.account as { login?: string; type?: string } | null | undefined;
  if (!account?.login) return; // no per-repo account (e.g. an Enterprise-level install) — nothing to record
  const installationId = String(installation.id);
  await prisma.githubAppInstallation.upsert({
    where: { installationId },
    create: {
      installationId,
      accountLogin: account.login,
      accountType: account.type ?? "User",
    },
    update: {
      accountLogin: account.login,
      accountType: account.type ?? "User",
      suspendedAt: null,
    },
  });
  // Folded in rather than left to each caller: "registered the installation
  // but never attached its repos" is precisely the state that silently drops
  // every webhook (github-webhooks.ts gates both handlers on
  // repo.installationId) while the registry table looks perfectly healthy.
  // Both callers reaching this the same way is the point.
  await attachInstallationRepos(installationId);
}

/** Every repo full_name this installation was actually granted, read with the installation's own token — the authoritative list of what it covers. */
async function listReposForInstallation(installationId: string): Promise<string[]> {
  const octokit = new Octokit({ auth: await getInstallationToken(installationId) });
  const fullNames: string[] = [];
  // Same envelope note as listInstallationRepos above — the paginate plugin
  // unwraps `{repositories: [...]}`, so each response.data is the flat array.
  for await (const response of octokit.paginate.iterator(octokit.rest.apps.listReposAccessibleToInstallation, {
    per_page: 100,
  })) {
    fullNames.push(...response.data.map((r) => r.full_name));
  }
  return fullNames;
}

/**
 * Re-links every known Repo row this installation covers back to it — the
 * inverse of releaseInstallation, and the reason reinstalling actually heals
 * anything. An uninstall or suspend nulls installationId across every repo it
 * touched; without this, nothing ever puts it back, since the only other
 * writer is addRepoForUser, which fires only when a repo is added *through*
 * the installation browser. A repo added any other way, or orphaned by an
 * earlier uninstall, stays null forever and every webhook for it is dropped.
 *
 * Repos pointing at a *different* id get re-pointed rather than skipped: a
 * reinstall issues a brand-new installation id, so a stale one left behind by
 * a missed uninstall delivery is exactly what needs replacing. Safe because a
 * repo's owner account can only ever have one installation on it.
 *
 * Deliberately scoped to what GitHub reports this installation covers, never
 * the whole account — an installation can be granted "selected repositories,"
 * and pointing a repo at one that excludes it would hand resolveSyncToken a
 * token that 404s on every call with no fallback (see its doc comment). A
 * null installationId is a strictly better state than a wrong one.
 */
export async function attachInstallationRepos(installationId: string): Promise<number> {
  const covered = new Set(await listReposForInstallation(installationId));
  if (covered.size === 0) return 0;

  // Two bounded queries rather than an updateMany per repo: an installation
  // may cover hundreds of repos, of which we typically track a handful.
  const owners = [...new Set([...covered].map((fullName) => fullName.split("/")[0]))];
  const known = await prisma.repo.findMany({
    where: { owner: { in: owners } },
    select: { id: true, owner: true, name: true, installationId: true },
  });

  const toAttach = known.filter(
    (r) => covered.has(`${r.owner}/${r.name}`) && r.installationId !== installationId
  );
  if (toAttach.length === 0) return 0;

  await prisma.repo.updateMany({
    where: { id: { in: toAttach.map((r) => r.id) } },
    data: { installationId },
  });
  return toAttach.length;
}

/** The direct inverse of releaseRepo, for when an installation's repo selection grows. */
export async function attachRepo(owner: string, name: string, installationId: string) {
  await prisma.repo.updateMany({ where: { owner, name }, data: { installationId } });
}

/** installationId no longer resolves to a usable token — fall back instead of failing every sync forever. Exported for lib/github-webhooks.ts's uninstall/suspend/repo-removal handlers. */
export async function releaseInstallation(installationId: string) {
  await prisma.repo.updateMany({ where: { installationId }, data: { installationId: null } });
}

export async function releaseRepo(owner: string, name: string) {
  await prisma.repo.updateMany({ where: { owner, name }, data: { installationId: null } });
}
