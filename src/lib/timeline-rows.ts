/**
 * Shape and ordering for the branches the vertical timeline renders.
 *
 * This module used to also collapse dense stretches of history into summary
 * period rows and mark quiet gaps between them. That machinery existed to
 * make a full-history view readable on a repo with hundreds of branches; the
 * view is now a fixed window you step through two branches at a time, so the
 * collapsing had nothing left to do and went with it.
 *
 * Pure over its inputs: no Prisma, and no dates read from the ambient clock
 * on the client — every instant comes from the server render, so hydration
 * can't disagree with it.
 */

/**
 * Branches on screen at once.
 *
 * Lives here, not in the client component that renders them: a Server
 * Component importing a value from a "use client" module gets a client
 * *reference* rather than the value, so the page was passing a function
 * where Prisma wanted a number. This module has no server-only imports, so
 * both sides can share it.
 */
export const TIMELINE_WINDOW_SIZE = 5;

/**
 * Commits per page in the side panel. Here for the same reason as
 * TIMELINE_WINDOW_SIZE: the server page renders the first page and the client
 * panel renders the rest, and a constant imported from a "use client" module
 * into a Server Component arrives as a client reference, not a number.
 */
export const COMMITS_PAGE_SIZE = 8;

/** A branch, joined to its PR. Mirrors what the timeline page selects. */
export type TimelineBranch = {
  name: string;
  baseSha: string | null;
  headSha: string | null;
  createdAt: Date;
  mergedAt: Date | null;
  commitCount: number;
  uniqueAuthors: number;
  contributorLogins: string[];
  significanceScore: number;
  colorIndex: number;
  baseRefName: string | null;
  prNumber: number | null;
  prTitle: string | null;
  prAuthorLogin: string | null;
  changedFiles: number | null;
  additions: number | null;
  deletions: number | null;
  labels: string[];
  checkStatus: "success" | "failure" | "pending" | null;
  reviewDecision: string | null;
  mergedByLogin: string | null;
  reviewers: string[];
};

/**
 * When a branch last did anything: its merge if it landed, otherwise its
 * creation. This is what each card is dated by and what the list orders on —
 * not creation alone, which would bury a branch opened months ago and merged
 * yesterday beneath far less current work.
 */
export const lastActivity = (b: TimelineBranch): Date => b.mergedAt ?? b.createdAt;

/** Most recently active first. Copies rather than sorting the caller's array in place. */
export function sortBranchesByActivity(branches: TimelineBranch[]): TimelineBranch[] {
  return [...branches].sort((a, b) => lastActivity(b).getTime() - lastActivity(a).getTime());
}
