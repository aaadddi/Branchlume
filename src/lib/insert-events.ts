import { prisma } from "./prisma.ts";
import type { NormalizedEvent } from "./github-sync.ts";
import type { EventType } from "../generated/prisma/client.js";
import { classifyCommit } from "./agent-attribution.ts";

/** Bulk-inserts normalized events (skipping dupes) and upserts their authors. */
export async function insertEvents(repoId: string, events: NormalizedEvent[]) {
  if (events.length === 0) return;

  await prisma.event.createMany({
    data: events.map((e) => {
      // Only real commits get attributed — a pr_merged/branch_created/tag
      // event isn't authored code, and classifying it would double-count
      // against the commit it already represents.
      const attribution = e.type === "commit" ? classifyCommit(e) : null;
      return {
        repoId,
        type: e.type as EventType,
        sha: e.sha,
        parentShas: e.parentShas,
        authorLogin: e.authorLogin,
        authorName: e.authorName,
        authorEmail: e.authorEmail,
        authorAvatarUrl: e.authorAvatarUrl,
        branch: e.branch,
        timestamp: e.timestamp,
        messageSummary: e.messageSummary,
        messageBody: e.messageBody ?? null,
        committerLogin: e.committerLogin ?? null,
        authorKind: attribution?.authorKind ?? null,
        agentName: attribution?.agentName ?? null,
        attributionConfidence: attribution?.confidence ?? null,
      };
    }),
    skipDuplicates: true,
  });

  // Prefers an event that actually carries name/email/avatar (real "commit"
  // events do; PR-merge/branch-created/release-tag events don't, they only
  // ever have authorLogin) over whichever one happens to be last in the
  // array for a given login — a same-call PR-merge event for a login that
  // also committed shouldn't blank out the richer identity just because it
  // was processed second.
  const authorsByLogin = new Map<string, NormalizedEvent>();
  for (const e of events) {
    if (!e.authorLogin) continue;
    const existing = authorsByLogin.get(e.authorLogin);
    if (!existing || (!existing.authorName && !existing.authorEmail && !existing.authorAvatarUrl)) {
      authorsByLogin.set(e.authorLogin, e);
    }
  }

  await Promise.all(
    [...authorsByLogin.entries()].map(([login, e]) =>
      prisma.author.upsert({
        where: { repoId_login: { repoId, login } },
        create: { repoId, login, name: e.authorName, email: e.authorEmail, avatarUrl: e.authorAvatarUrl },
        // undefined (not null) for a field this particular event didn't carry
        // — Prisma treats undefined as "leave it alone," so a previously
        // synced real name/email/avatar for this login survives a later
        // event (e.g. a PR-merge) that only ever has authorLogin.
        update: {
          name: e.authorName ?? undefined,
          email: e.authorEmail ?? undefined,
          avatarUrl: e.authorAvatarUrl ?? undefined,
        },
      })
    )
  );
}
