// What a user is allowed to spend on LLM output, and on which features.
//
// One module, checked in two places (AI-FEATURES.md §5): the enqueue path reads
// it so the UI can say "3 of 5 left" without a queue round-trip, and the worker
// reads it again immediately before the call, which is the check that actually
// protects the bill. A bound server action is still directly callable, so the
// UI-side check can never be the only one — the same reasoning the repo page's
// resync action already uses.
//
// Relative .ts imports, not @/ aliases: reachable from the standalone worker.
import { prisma } from "./prisma.ts";
import type { Plan } from "../generated/prisma/client.js";

/**
 * Everything the app can spend a model call on. Mirrors InsightKind, but is
 * declared here rather than imported from Prisma because quotas are a product
 * concept — a kind can exist in the schema before it has a price.
 */
export const METERED_KINDS = [
  "digest",
  "branch_story",
  "commit_explain",
  "why",
  "impact",
  "break_risk",
  "compare",
  "architecture",
  "answer",
] as const;
export type MeteredKind = (typeof METERED_KINDS)[number];

/** Calls per calendar month. `null` = unlimited, `0` = not on this plan at all. */
type Limit = number | null;

/**
 * The whole pricing model, in one table.
 *
 * Note what is NOT here: risk flags, change chips, coupling counts, test-gap
 * detection and attribution stats. Those are deterministic — they cost nothing
 * to produce, so they are free on every plan, unmetered, forever. Only LLM
 * output appears below. That is the entire gating principle.
 */
export const PLAN_LIMITS: Record<Plan, Record<MeteredKind, Limit>> = {
  free: {
    digest: 30,
    branch_story: 5,
    commit_explain: 10,
    compare: 3,
    // Pro-only features. Deliberately 0 rather than a small number: a quota of
    // two teaches someone the feature exists and then takes it away, which
    // reads worse than not offering it.
    why: 0,
    impact: 0,
    break_risk: 0,
    architecture: 0,
    answer: 0,
  },
  pro: {
    digest: null,
    branch_story: null,
    commit_explain: null,
    compare: null,
    why: null,
    impact: null,
    break_risk: null,
    architecture: null,
    answer: null,
  },
};

/**
 * Kinds a user's own API key unlocks the *quota* on, but not the *gate*.
 *
 * The distinction matters and is the one real pricing judgement in this file.
 * A metered limit exists because inference costs us money — so a user paying
 * for their own inference should not be counted. A Pro-only feature is a tier
 * boundary, not a cost boundary; if bringing a key unlocked those too, Pro
 * would buy nothing and nobody would ever subscribe.
 *
 * So: own key => unlimited digests, stories, explanations and compares on the
 * free plan. Pro still buys Why, Impact, Architecture, Ask, plus repo count,
 * delivery and retention. Flip this by moving a kind's free limit above.
 */
function ownKeyLifts(kind: MeteredKind): boolean {
  return PLAN_LIMITS.free[kind] !== 0;
}

export type Allowance =
  | { allowed: true; remaining: number | null; ownKey: boolean }
  | { allowed: false; reason: "plan"; used: 0; limit: 0 }
  | { allowed: false; reason: "quota"; used: number; limit: number };

/** "YYYY-MM" in UTC — the bucket AiUsage rows are keyed by. */
export function usageMonth(now = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Whether this user may spend a call of this kind right now.
 *
 * Reads usage across BOTH own-key and our-key rows for the month, then applies
 * the limit only to the our-key half — otherwise a user who spent their own
 * budget in January would find our quota consumed too.
 */
export async function checkAllowance(userId: string, kind: MeteredKind): Promise<Allowance> {
  const [user, key, rows] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { plan: true } }),
    prisma.userLlmKey.findUnique({ where: { userId }, select: { provider: true, lastError: true } }),
    prisma.aiUsage.findMany({
      where: { userId, month: usageMonth(), kind },
      select: { calls: true, ownKey: true },
    }),
  ]);
  if (!user) return { allowed: false, reason: "plan", used: 0, limit: 0 };

  // A key that last failed authentication is not a usable key — treat the user
  // as being on ours until they fix it, rather than failing every job.
  const ownKey = Boolean(key && !key.lastError);
  const limit = PLAN_LIMITS[user.plan][kind];

  if (limit === null) return { allowed: true, remaining: null, ownKey };
  if (limit === 0) {
    // Pro-only, and an own key does not open it. See ownKeyLifts above.
    if (!(ownKey && ownKeyLifts(kind))) return { allowed: false, reason: "plan", used: 0, limit: 0 };
  }
  if (ownKey && ownKeyLifts(kind)) return { allowed: true, remaining: null, ownKey: true };

  const used = rows.filter((r) => !r.ownKey).reduce((n, r) => n + r.calls, 0);
  if (used >= limit) return { allowed: false, reason: "quota", used, limit };
  return { allowed: true, remaining: limit - used, ownKey };
}

/**
 * Records one call that actually reached a provider.
 *
 * Never called for a cached insight (an inputHash hit costs nothing and must
 * not consume anyone's quota) — see runDigestPipeline, which only reports usage
 * on the branch that generates.
 */
export async function recordUsage(params: {
  userId: string;
  kind: MeteredKind;
  ownKey: boolean;
  tokensIn: number;
  tokensOut: number;
}): Promise<void> {
  const { userId, kind, ownKey, tokensIn, tokensOut } = params;
  await prisma.aiUsage.upsert({
    where: { userId_month_kind_ownKey: { userId, month: usageMonth(), kind, ownKey } },
    create: { userId, month: usageMonth(), kind, ownKey, calls: 1, tokensIn, tokensOut },
    update: {
      calls: { increment: 1 },
      tokensIn: { increment: tokensIn },
      tokensOut: { increment: tokensOut },
    },
  });
}

/** Everything the settings page needs to render the plan section in one query set. */
export async function getUsageSummary(userId: string): Promise<{
  plan: Plan;
  ownKey: boolean;
  rows: Array<{ kind: MeteredKind; used: number; limit: Limit }>;
}> {
  const [user, key, usage] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { plan: true } }),
    prisma.userLlmKey.findUnique({ where: { userId }, select: { lastError: true } }),
    prisma.aiUsage.findMany({
      where: { userId, month: usageMonth() },
      select: { kind: true, calls: true, ownKey: true },
    }),
  ]);
  const plan: Plan = user?.plan ?? "free";
  const ownKey = Boolean(key && !key.lastError);

  return {
    plan,
    ownKey,
    rows: METERED_KINDS.map((kind) => ({
      kind,
      used: usage.filter((u) => u.kind === kind && !u.ownKey).reduce((n, u) => n + u.calls, 0),
      limit: ownKey && ownKeyLifts(kind) ? null : PLAN_LIMITS[plan][kind],
    })),
  };
}
