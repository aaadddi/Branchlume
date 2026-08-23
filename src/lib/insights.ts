// Cache-or-generate for one insight, with the entitlement checks and cost
// accounting attached.
//
// Extracted from digest.ts's pipeline because every insight kind after the
// first repeats the same five steps: hash the exact inputs, look for an
// existing row, check the user may spend, resolve whose key pays, generate,
// record what it cost. AI-FEATURES.md queues seven more kinds behind this —
// they differ only in how they build a prompt, which is what stays in each
// feature's own module.
//
// Relative .ts imports, not @/ aliases: reachable from the standalone worker.
import { createHash } from "node:crypto";
import { prisma } from "./prisma.ts";
import { generateJson, modelForTier, LlmAuthError, type JsonSchema, type ModelTier } from "./llm.ts";
import { resolveLlmCredentials, markLlmKeyFailed } from "./llm-credentials.ts";
import { checkAllowance, recordUsage, type MeteredKind } from "./entitlements.ts";
import type { InsightKind } from "../generated/prisma/client.js";

/**
 * Which prompts justify a stronger model, and which do not.
 *
 * The split is by the SHAPE of the output, not by how important the feature
 * feels. A prompt whose job is to pick a few labels or restate given signals in
 * one hedged sentence is doing classification — the schema constrains it, the
 * facts are already computed, and a bigger model mostly costs more. A prompt
 * asked to read a whole diff and notice that a branch drifted from its stated
 * intent is doing reasoning a reader will notice being wrong.
 *
 * Kept beside the kinds rather than in llm.ts, which knows about providers and
 * should not need to know what a branch story is.
 */
export const KIND_TIERS: Record<InsightKind, ModelTier> = {
  // Long-form reasoning over a full diff or a body of evidence, read closely.
  digest: "quality",
  branch_story: "quality",
  why: "quality",
  answer: "quality",
  architecture: "quality",
  // Short, constrained, or built from facts that are already decided.
  commit_explain: "fast",
  compare: "fast",
  impact: "fast",
  break_risk: "fast",
};

/** A stated precondition failing — AI disabled, no key, nothing to summarize. No backoff fixes any of these. */
export class InsightError extends Error {}

/** Identical inputs must hash identically, so the Insight unique key can dedupe them. */
export function hashInput(prompt: string): string {
  return createHash("sha256").update(prompt).digest("hex");
}

export type InsightRun<T> = {
  body: T;
  insightId: string;
  /** True when this was served from an existing row — no provider was called, nobody was charged. */
  cached: boolean;
  /** Which provider/model produced it. Only set when a call actually happened. */
  model?: string;
};

/**
 * Returns the stored insight for these exact inputs, generating it only if it
 * doesn't already exist.
 *
 * The cache key is (repo, subjectType, subjectKey, kind, promptVersion) with
 * subjectKey carrying the input hash for content-addressed kinds — so a retried
 * job, a reopened page, or two users asking the same question all collapse onto
 * one row and one bill. Bumping a kind's prompt version legitimately recomputes
 * instead of silently blending outputs from two different prompts.
 */
export async function runInsight<T>(params: {
  repoId: string;
  kind: InsightKind;
  /** The quota bucket. Separate from `kind` because pricing is a product concept — see entitlements.ts. */
  meteredAs: MeteredKind;
  subjectType: string;
  subjectKey: string;
  promptVersion: number;
  prompt: string;
  schema: JsonSchema;
  systemInstruction: string;
  /** Who asked: whose key pays, whose quota is charged. Null for scheduled work. */
  userId: string | null;
  /**
   * Eval mode: generate, return, and persist NOTHING.
   *
   * The eval runner is a first-class consumer of these same generators — the
   * whole point is to measure what production would actually produce, so it
   * must go through this function rather than a parallel copy that could drift
   * from it. But it must not read the cache (every case would return the
   * answer from before the prompt changed, measuring nothing), must not charge
   * anyone (nobody asked), and must not write (a run against a candidate prompt
   * would poison the rows real readers see).
   */
  evalMode?: boolean;
  /**
   * Overrides the model for this one call. Only the eval runner passes it —
   * running one prompt against two models is what separates a prompt
   * regression from a model regression, which is the reason lib/llm.ts has a
   * provider seam at all (ROADMAP.md R3).
   */
  model?: string;
}): Promise<InsightRun<T>> {
  const { repoId, kind, meteredAs, subjectType, subjectKey, promptVersion, userId, evalMode } = params;

  const existing = evalMode
    ? null
    : await prisma.insight.findUnique({
        where: {
          repoId_subjectType_subjectKey_kind_promptVersion: {
            repoId,
            subjectType,
            subjectKey,
            kind,
            promptVersion,
          },
        },
      });
  // A cache hit reaches no provider, so it charges no quota and bills no key.
  // This is checked before the allowance on purpose: a user at their limit can
  // still re-read what they already generated.
  if (existing) return { body: existing.body as T, insightId: existing.id, cached: true };

  // The authoritative allowance check. The enqueue path checks too, so the UI
  // can refuse instantly, but a bound server action is directly callable and
  // only this one runs immediately before money is spent.
  if (userId && !evalMode) {
    const allowance = await checkAllowance(userId, meteredAs);
    if (!allowance.allowed) {
      throw new InsightError(
        allowance.reason === "plan"
          ? "That feature isn't included on your plan"
          : `Monthly limit reached (${allowance.used}/${allowance.limit})`
      );
    }
  }

  const credentials = await resolveLlmCredentials(userId);
  if (!credentials) throw new InsightError("no LLM provider is configured");

  let result;
  try {
    result = await generateJson<T>({
      prompt: params.prompt,
      schema: params.schema,
      systemInstruction: params.systemInstruction,
      credentials,
      // An explicit model wins — that is the eval runner comparing two models
      // on one prompt. Otherwise the kind picks its tier.
      model: params.model ?? modelForTier(credentials.provider, KIND_TIERS[kind]),
    });
  } catch (err) {
    // Their key, their problem to fix — but only if it was theirs. Flagging the
    // row stops every later job silently falling back onto our bill without the
    // user ever being told the key went bad.
    if (err instanceof LlmAuthError && credentials.userId) {
      await markLlmKeyFailed(credentials.userId, (err as Error).message);
    }
    throw err;
  }

  // Nothing is written in eval mode — see the flag's own comment. The model
  // that actually ran is reported back so a run can label its own results.
  if (evalMode) {
    return { body: result.data, insightId: "", cached: false, model: `${result.provider}/${result.model}` };
  }

  // Upsert rather than create: two jobs racing on the same inputs would
  // otherwise have one of them die on the unique constraint after already
  // paying for the call. Whoever lands first wins; the loser's tokens are
  // spent either way, so at least return a usable row.
  const insight = await prisma.insight.upsert({
    where: {
      repoId_subjectType_subjectKey_kind_promptVersion: { repoId, subjectType, subjectKey, kind, promptVersion },
    },
    create: {
      repoId,
      subjectType,
      subjectKey,
      kind,
      promptVersion,
      model: `${result.provider}/${result.model}`,
      inputHash: hashInput(params.prompt),
      body: result.data as object,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
    },
    update: {},
  });

  if (userId && !evalMode) {
    await recordUsage({
      userId,
      kind: meteredAs,
      ownKey: Boolean(credentials.userId),
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
    });
  }

  console.log(
    `[insight] ${kind} ${subjectType}:${subjectKey} — ${result.tokensIn} in / ${result.tokensOut} out ` +
      `(${result.provider}/${result.model})`
  );

  return { body: result.data, insightId: insight.id, cached: false };
}
