// Whose API key pays for a given insight.
//
// Deliberately separate from lib/llm.ts, which stays free of any database
// import: llm.ts is the provider transport and is unit-testable without a
// Postgres connection, this is the policy layer on top. Same split as
// github-sync.ts (transport) vs. user-github.ts (token resolution) — and this
// mirrors resolveSyncToken's shape on purpose, because it answers the same
// question for a different vendor.
import { prisma } from "./prisma.ts";
import { appLlmCredentials, isLlmProvider, type LlmCredentials } from "./llm.ts";

/**
 * The user's own key if they have a working one, otherwise the deployment's.
 *
 * `userId` is nullable because not every insight has a person behind it — a
 * scheduled digest has a repo but no clicker. Those run on our key, which is
 * also why the quota for them is counted against nobody.
 */
export async function resolveLlmCredentials(userId: string | null): Promise<LlmCredentials | null> {
  if (userId) {
    const row = await prisma.userLlmKey.findUnique({ where: { userId } });
    // A key whose last call was rejected is not a usable key. Falling back
    // silently would quietly move their spend onto our bill, so the settings
    // page surfaces lastError and the fallback is explicit, not invisible.
    if (row && !row.lastError && isLlmProvider(row.provider)) {
      return { provider: row.provider, apiKey: row.apiKey, model: row.model, userId };
    }
  }
  return appLlmCredentials();
}

/**
 * Marks a user's key as broken after the provider rejected it.
 *
 * Stores the reason rather than deleting the row: the settings page needs to
 * say *why* the key stopped working, and a user who pasted a key with the wrong
 * scopes should see that rather than an empty field they assume they imagined.
 */
export async function markLlmKeyFailed(userId: string, reason: string): Promise<void> {
  await prisma.userLlmKey
    .update({ where: { userId }, data: { lastError: reason.slice(0, 300) } })
    .catch(() => {});
}

/** Last 4 characters, all a UI ever needs to identify which key is stored. */
export function keyHint(apiKey: string): string {
  return apiKey.trim().slice(-4);
}
