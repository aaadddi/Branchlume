// No imports here on purpose — this is the one piece of src/lib/repos.ts
// that a client component (sync-repo-panel.tsx) needs, and repos.ts pulls
// in BullMQ/ioredis (Node-only) at module scope. Importing from repos.ts
// directly in a client component breaks the browser build.

/** No premium tier exists yet — every account is on this cap until one does. */
export const FREE_TIER_REPO_LIMIT = 2;

export type SyncActionResult =
  | { ok: true; repoId: string; isNew: boolean }
  | { ok: false; error: "limit_reached" | "unauthenticated" | "invalid_input" };
