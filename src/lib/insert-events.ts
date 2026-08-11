import { prisma } from "./prisma.ts";
import type { NormalizedEvent } from "./github-sync.ts";
import type { EventType } from "../generated/prisma/client.js";

/** Bulk-inserts normalized events (skipping dupes) and upserts their authors. */
export async function insertEvents(repoId: string, events: NormalizedEvent[]) {
  if (events.length === 0) return;

  await prisma.event.createMany({
    data: events.map((e) => ({
      repoId,
      type: e.type as EventType,
      sha: e.sha,
      parentShas: e.parentShas,
      authorLogin: e.authorLogin,
      authorName: e.authorName,
      authorEmail: e.authorEmail,
      branch: e.branch,
      timestamp: e.timestamp,
      messageSummary: e.messageSummary,
    })),
    skipDuplicates: true,
  });

  const authorsByLogin = new Map<string, NormalizedEvent>();
  for (const e of events) {
    if (e.authorLogin) authorsByLogin.set(e.authorLogin, e);
  }

  await Promise.all(
    [...authorsByLogin.entries()].map(([login, e]) =>
      prisma.author.upsert({
        where: { repoId_login: { repoId, login } },
        create: { repoId, login, name: e.authorName, email: e.authorEmail },
        update: { name: e.authorName, email: e.authorEmail },
      })
    )
  );
}
