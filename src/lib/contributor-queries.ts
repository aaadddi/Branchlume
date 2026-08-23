// Who is contributing across a user's repos, and what their work looks like.
//
// The per-repo Contributors page already answers "who works on this project".
// The dashboard question is different and only this app can answer it: across
// everything you watch, who is active, where do they work, and how much of
// their output is agent-written. That last column is the whole reason this is
// worth a widget rather than a link to the existing page.
//
// Entirely deterministic — a group-by over classification and paths that
// already exist. No model, no metering, free on every plan.
import { prisma } from "@/lib/prisma";
import { areaOf } from "@/lib/commit-files";

export type Contributor = {
  login: string;
  name: string | null;
  avatarUrl: string | null;
  commits: number;
  /** Of those commits, how many were agent-written. */
  agentCommits: number;
  /** How much of the agent share is stated evidence rather than deduced from cadence. */
  agentVerified: number;
  lastActive: Date;
  /** Repos this person has landed commits in, most active first. */
  repos: string[];
  /** Where their work concentrates. Empty until CommitFile has caught up with their commits. */
  areas: string[];
};

/** Enough people to see a team, few enough to stay a widget rather than a page. */
const LIMIT = 6;

export async function getContributorsForUser(userId: string, since: Date | null): Promise<Contributor[]> {
  const access = await prisma.repoAccess.findMany({
    where: { userId, repo: { archivedAt: null } },
    select: { repoId: true },
  });
  const repoIds = access.map((a) => a.repoId);
  if (repoIds.length === 0) return [];

  const commits = await prisma.event.findMany({
    where: {
      repoId: { in: repoIds },
      // `commit` only, deliberately, and for two reasons that agree.
      //
      // Merging someone's pull request is not authoring their work, so counting
      // merges as contributions overstates whoever presses the button. And the
      // attribution widget sits on this same dashboard filtering the same way —
      // including merges here made the two report 46% and 72% agent-written for
      // one person on one dataset, which reads as a bug in whichever the reader
      // happens to distrust.
      type: "commit",
      authorLogin: { not: null },
      ...(since ? { timestamp: { gte: since } } : {}),
    },
    select: {
      sha: true,
      authorLogin: true,
      authorName: true,
      authorAvatarUrl: true,
      authorKind: true,
      attributionConfidence: true,
      timestamp: true,
      repo: { select: { name: true } },
    },
  });
  if (commits.length === 0) return [];

  type Acc = Omit<Contributor, "repos" | "areas"> & { repoCounts: Map<string, number>; shas: string[] };
  const byLogin = new Map<string, Acc>();

  for (const c of commits) {
    const login = c.authorLogin!;
    const entry = byLogin.get(login) ?? {
      login,
      name: c.authorName,
      // Avatars are per-Event and can be null on older rows; keep the first
      // non-null rather than whichever commit happens to sort last.
      avatarUrl: null,
      commits: 0,
      agentCommits: 0,
      agentVerified: 0,
      lastActive: c.timestamp,
      repoCounts: new Map<string, number>(),
      shas: [],
    };

    entry.commits++;
    if (c.authorKind === "agent") {
      entry.agentCommits++;
      if (c.attributionConfidence === "verified") entry.agentVerified++;
    }
    entry.avatarUrl ??= c.authorAvatarUrl;
    entry.name ??= c.authorName;
    if (c.timestamp > entry.lastActive) entry.lastActive = c.timestamp;
    entry.repoCounts.set(c.repo.name, (entry.repoCounts.get(c.repo.name) ?? 0) + 1);
    if (c.sha) entry.shas.push(c.sha);

    byLogin.set(login, entry);
  }

  const top = [...byLogin.values()].sort((a, b) => b.commits - a.commits).slice(0, LIMIT);

  // Areas come from CommitFile, which only covers commits whose file lists have
  // been recorded. Fetched once for everyone in the list rather than per
  // person — six queries for six contributors would be six round-trips for one
  // widget.
  const files = await prisma.commitFile.findMany({
    where: { repoId: { in: repoIds }, sha: { in: top.flatMap((t) => t.shas) } },
    select: { sha: true, path: true },
  });
  const areaBySha = new Map<string, string[]>();
  for (const f of files) areaBySha.set(f.sha, [...(areaBySha.get(f.sha) ?? []), areaOf(f.path)]);

  return top.map((t) => {
    const counts = new Map<string, number>();
    for (const sha of t.shas) {
      for (const area of areaBySha.get(sha) ?? []) counts.set(area, (counts.get(area) ?? 0) + 1);
    }
    return {
      login: t.login,
      name: t.name,
      avatarUrl: t.avatarUrl,
      commits: t.commits,
      agentCommits: t.agentCommits,
      agentVerified: t.agentVerified,
      lastActive: t.lastActive,
      repos: [...t.repoCounts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name),
      areas: [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([area]) => area),
    };
  });
}
