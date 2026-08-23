import { prisma } from "./prisma.ts";
import type { PullRequestSnapshot } from "./github-sync.ts";

/** Full-replace upsert by (repoId, number) — cheap enough to refetch and overwrite in full on every sync, same approach as upsertBranches. Batched into one transaction rather than one round-trip per row. */
export async function upsertPullRequests(repoId: string, prs: PullRequestSnapshot[]) {
  if (prs.length === 0) return;
  await prisma.$transaction(
    prs.map((pr) =>
      prisma.pullRequest.upsert({
        where: { repoId_number: { repoId, number: pr.number } },
        create: {
          repoId,
          number: pr.number,
          title: pr.title,
          authorLogin: pr.authorLogin,
          state: pr.state,
          isDraft: pr.isDraft,
          headRefName: pr.headRefName,
          baseRefName: pr.baseRefName,
          createdAt: pr.createdAt,
          updatedAt: pr.updatedAt,
          closedAt: pr.closedAt,
          mergedAt: pr.mergedAt,
          additions: pr.additions,
          deletions: pr.deletions,
          changedFiles: pr.changedFiles,
          commentCount: pr.commentCount,
          reviewDecision: pr.reviewDecision,
          labels: pr.labels,
          checkStatus: pr.checkStatus,
          mergedByLogin: pr.mergedByLogin,
          reviewers: pr.reviewers,
          body: pr.body,
          reviews: { create: pr.reviews },
        },
        update: {
          title: pr.title,
          authorLogin: pr.authorLogin,
          state: pr.state,
          isDraft: pr.isDraft,
          headRefName: pr.headRefName,
          baseRefName: pr.baseRefName,
          updatedAt: pr.updatedAt,
          closedAt: pr.closedAt,
          mergedAt: pr.mergedAt,
          additions: pr.additions,
          deletions: pr.deletions,
          changedFiles: pr.changedFiles,
          commentCount: pr.commentCount,
          reviewDecision: pr.reviewDecision,
          labels: pr.labels,
          checkStatus: pr.checkStatus,
          mergedByLogin: pr.mergedByLogin,
          reviewers: pr.reviewers,
          body: pr.body,
          // Replaced wholesale rather than diffed: a review can be dismissed
          // or superseded, GitHub's latestReviews is already "one per reviewer,
          // most recent", and there is no id worth tracking across syncs. Same
          // mutable-snapshot reasoning as the PR row itself.
          reviews: { deleteMany: {}, create: pr.reviews },
          syncedAt: new Date(),
        },
      })
    )
  );
}
