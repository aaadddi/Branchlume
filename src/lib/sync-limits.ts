// No imports here on purpose — this is the one piece of src/lib/repos.ts
// that a client component (sync-repo-panel.tsx) needs, and repos.ts pulls
// in BullMQ/ioredis (Node-only) at module scope. Importing from repos.ts
// directly in a client component breaks the browser build.

/**
 * How many repos an account may sync, by plan.
 *
 * Deliberately generous relative to the LLM quotas: syncing a repo costs GitHub
 * API calls and worker time, which are cheap, while inference is what actually
 * scales with money. The quotas in lib/entitlements.ts are the real limit; this
 * is here so one person cannot point the worker at forty repositories.
 */
export const REPO_LIMITS = { free: 5, pro: 25 } as const;

/**
 * Kept as a named export because several call sites and the sync UI reference
 * it directly, and because a client component imports from this module — see
 * the note at the top of the file.
 */
export const FREE_TIER_REPO_LIMIT = REPO_LIMITS.free;

export type SyncActionResult =
  | { ok: true; repoId: string; isNew: boolean }
  | { ok: false; error: "limit_reached" | "unauthenticated" | "invalid_input" };
