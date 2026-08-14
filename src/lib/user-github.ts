import { Octokit } from "octokit";
import { prisma } from "./prisma.ts";
import { getInstallationToken, listUserInstallations, listInstallationRepos, refreshUserOAuthToken, isGithubAppConfigured } from "./github-app.ts";

/** The signed-in user's own GitHub OAuth token, captured by the Auth.js adapter at login. */
export async function getUserGithubToken(userId: string): Promise<string | null> {
  const account = await prisma.account.findFirst({
    where: { userId, provider: "github" },
    select: { access_token: true },
  });
  return account?.access_token ?? null;
}

/**
 * Which token to use for a GitHub API call against a repo. Priority:
 * 1. An installation token, if this repo was added via the GitHub App —
 *    the only path that works for private repos, and preferred for public
 *    ones too since it doesn't burn the user's own OAuth rate budget.
 * 2. The specific user's own OAuth token.
 * 3. The shared app-level token — public repos only, since it has no
 *    access to private ones at all.
 */
export async function resolveSyncToken(
  repo: { isPrivate: boolean; installationId: string | null },
  userId?: string | null
): Promise<string | undefined> {
  if (repo.installationId) return getInstallationToken(repo.installationId);
  if (userId) {
    const token = await getUserGithubToken(userId);
    if (token) return token;
  }
  if (repo.isPrivate) return undefined;
  return process.env.GITHUB_SYNC_TOKEN;
}

export type UserGithubRepo = {
  owner: string;
  name: string;
  isPrivate: boolean;
  description: string | null;
  pushedAt: string | null;
  stars: number;
};

const MAX_REPOS = 300;

/** Repos the given token's user owns, collaborates on, or belongs to via an org — for the dashboard's sync picker. */
export async function fetchUserGithubRepos(token: string): Promise<UserGithubRepo[]> {
  const octokit = new Octokit({ auth: token });
  const repos: UserGithubRepo[] = [];

  for await (const response of octokit.paginate.iterator(octokit.rest.repos.listForAuthenticatedUser, {
    per_page: 100,
    sort: "pushed",
    affiliation: "owner,collaborator,organization_member",
  })) {
    for (const r of response.data) {
      repos.push({
        owner: r.owner.login,
        name: r.name,
        isPrivate: r.private,
        description: r.description,
        pushedAt: r.pushed_at ?? null,
        stars: r.stargazers_count ?? 0,
      });
    }
    if (repos.length >= MAX_REPOS) break;
  }

  return repos.slice(0, MAX_REPOS);
}

export type UserInstallationRepo = UserGithubRepo & { installationId: string };

/**
 * Repos reachable via the user's connected GitHub App installation(s) —
 * separate from fetchUserGithubRepos, which only ever sees public repos
 * since the OAuth login token has no `repo` scope. Installations (including
 * shared org ones) are resolved live from GitHub on every call via
 * GET /user/installations, not tracked ourselves — that's the correct
 * source of truth for "does this user currently have access."
 */
export async function fetchUserInstallationRepos(userId: string): Promise<UserInstallationRepo[]> {
  if (!isGithubAppConfigured()) return [];

  const auth = await prisma.githubAppUserAuth.findUnique({ where: { userId } });
  if (!auth) return [];

  let accessToken = auth.accessToken;
  if (auth.expiresAt.getTime() <= Date.now()) {
    // The refresh token itself is also dead (~6mo lifetime) — nothing to do
    // but leave the stale row for Settings to show a "reconnect" prompt.
    if (auth.refreshTokenExpiresAt.getTime() <= Date.now()) return [];

    const refreshed = await refreshUserOAuthToken(auth.refreshToken);
    accessToken = refreshed.token;
    await prisma.githubAppUserAuth.update({
      where: { userId },
      data: {
        accessToken: refreshed.token,
        refreshToken: refreshed.refreshToken,
        expiresAt: new Date(refreshed.expiresAt),
        refreshTokenExpiresAt: new Date(refreshed.refreshTokenExpiresAt),
      },
    });
  }

  const installations = await listUserInstallations(accessToken);
  const repos: UserInstallationRepo[] = [];
  for (const installation of installations) {
    const installationId = String(installation.id);
    const installationRepos = await listInstallationRepos(accessToken, installationId);
    for (const r of installationRepos) {
      repos.push({
        owner: r.owner?.login ?? "",
        name: r.name,
        isPrivate: r.private,
        description: r.description,
        pushedAt: r.pushed_at ?? null,
        stars: r.stargazers_count ?? 0,
        installationId,
      });
    }
  }
  return repos;
}
