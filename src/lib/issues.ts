import { prisma } from "./prisma.ts";
import type { IssueSnapshot } from "./github-sync.ts";

/** Full-replace upsert by (repoId, number) — mirrors upsertPullRequests, including the batched transaction. */
export async function upsertIssues(repoId: string, issues: IssueSnapshot[]) {
  if (issues.length === 0) return;
  await prisma.$transaction(
    issues.map((issue) =>
      prisma.issue.upsert({
        where: { repoId_number: { repoId, number: issue.number } },
        create: {
          repoId,
          number: issue.number,
          title: issue.title,
          authorLogin: issue.authorLogin,
          state: issue.state,
          labels: issue.labels,
          assignees: issue.assignees,
          commentCount: issue.commentCount,
          createdAt: issue.createdAt,
          updatedAt: issue.updatedAt,
          closedAt: issue.closedAt,
        },
        update: {
          title: issue.title,
          authorLogin: issue.authorLogin,
          state: issue.state,
          labels: issue.labels,
          assignees: issue.assignees,
          commentCount: issue.commentCount,
          updatedAt: issue.updatedAt,
          closedAt: issue.closedAt,
          syncedAt: new Date(),
        },
      })
    )
  );
}
