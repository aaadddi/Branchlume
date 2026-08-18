import { prisma } from "./prisma.ts";
import type { IssueSnapshot } from "./github-sync.ts";

/** Full-replace upsert by (repoId, number) — mirrors upsertPullRequests. */
export async function upsertIssues(repoId: string, issues: IssueSnapshot[]) {
  for (const issue of issues) {
    await prisma.issue.upsert({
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
    });
  }
}
