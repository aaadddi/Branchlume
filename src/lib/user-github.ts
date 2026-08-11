import { Octokit } from "octokit";
import { prisma } from "./prisma.ts";

/** The signed-in user's own GitHub OAuth token, captured by the Auth.js adapter at login. */
export async function getUserGithubToken(userId: string): Promise<string | null> {
  const account = await prisma.account.findFirst({
    where: { userId, provider: "github" },
    select: { access_token: true },
  });
  return account?.access_token ?? null;
}

/**
 * Which token to use for a GitHub API call against a repo: a private repo
 * requires the specific user's own token (the shared token has no access to
 * it at all); a public repo can use either, so prefer the user's token when
 * one is available — falls back to the shared app-level token otherwise.
 */
export async function resolveSyncToken(
  isPrivate: boolean,
  userId?: string | null
): Promise<string | undefined> {
  if (userId) {
    const token = await getUserGithubToken(userId);
    if (token) return token;
  }
  if (isPrivate) return undefined;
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
