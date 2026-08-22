// The single place this app talks to a model provider. Everything else calls
// generateJson() — provider details, cost accounting, and retry policy stay
// here, so swapping providers or A/B-ing two models against one prompt (the
// eval harness in R3) touches one file.
//
// THREE providers, not one. The original reason for this seam was portability;
// the reason it now carries three implementations is bring-your-own-key: a user
// on the free tier can supply their own Gemini, OpenAI, or Anthropic key and
// pay their own inference costs, which drops our marginal cost on that account
// to zero. Whoever's key it is, the calling code is identical.
//
// Relative .ts imports, not @/ aliases: this is reachable from the standalone
// worker (plain `node`, no path-alias resolution). Same rule as lib/queue.ts.
import { GoogleGenAI, type Schema as GeminiSchema } from "@google/genai";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";

export const LLM_PROVIDERS = ["gemini", "openai", "anthropic"] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

export function isLlmProvider(v: string | null | undefined): v is LlmProvider {
  return (LLM_PROVIDERS as readonly string[]).includes(v ?? "");
}

/**
 * Per-provider default model. Overridable by env so a model rename doesn't need
 * a deploy — the same reason the Gemini default was already an env read.
 *
 * These are deliberately different tiers, because "cheap enough to run on every
 * commit" means something different per provider. Gemini Flash is the app's own
 * default (see ROADMAP.md §2: Flash for per-unit summaries, promote to Pro only
 * where quality visibly demands it). The other two only ever run on a user's own
 * key, so the default there leans toward quality rather than our margin.
 */
export const DEFAULT_MODELS: Record<LlmProvider, string> = {
  gemini: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
  openai: process.env.OPENAI_MODEL ?? "gpt-5.4-mini",
  anthropic: process.env.ANTHROPIC_MODEL ?? "claude-opus-5",
};

const ENV_KEYS: Record<LlmProvider, string> = {
  gemini: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
};

/** Whose key is paying for a call, and which model it selects. */
export type LlmCredentials = {
  provider: LlmProvider;
  apiKey: string;
  /** Null means "this provider's default model". */
  model: string | null;
  /** Present only for a user-supplied key — drives per-user metering and the "you're on your own key" UI. */
  userId?: string;
};

/**
 * The deployment's own credentials, if any. Gemini is checked first because it
 * is what the app is built and priced around; the other two exist here so a
 * self-hosted deployment can run entirely on OpenAI or Anthropic without a
 * Gemini account.
 */
export function appLlmCredentials(): LlmCredentials | null {
  for (const provider of LLM_PROVIDERS) {
    const apiKey = process.env[ENV_KEYS[provider]];
    if (apiKey) return { provider, apiKey, model: null };
  }
  return null;
}

/** Whether AI features can run at all on the app's own keys. Callers use this to degrade rather than throw. */
export function isLlmConfigured(): boolean {
  return appLlmCredentials() !== null;
}

export type LlmResult<T> = {
  data: T;
  provider: LlmProvider;
  model: string;
  tokensIn: number;
  tokensOut: number;
};

// --- Schema -----------------------------------------------------------------

/**
 * A provider-neutral JSON Schema subset — the intersection of what all three
 * providers accept for structured output.
 *
 * Prompts are written against this rather than against any one SDK's schema
 * type. That matters more than it looks: the previous version of this file used
 * @google/genai's `Type.OBJECT` enum directly in digest.ts, which silently made
 * every prompt in the app Gemini-only. Nine more prompts are coming (see
 * AI-FEATURES.md); converting them later would have been nine edits instead of
 * one.
 */
export type JsonSchema = {
  type: "object" | "array" | "string" | "number" | "integer" | "boolean";
  description?: string;
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  required?: string[];
  enum?: string[];
};

/**
 * OpenAI's strict mode (and Anthropic's json_schema format) want every object
 * closed and every declared property required. Rather than make each prompt
 * remember that, normalize here.
 *
 * Note this makes every property required by construction. That is right for
 * every prompt this app has — an insight with a missing field is a broken
 * insight, and "nothing to report" is expressed as an empty string or empty
 * array, never an absent key (see DigestBody.minorNote). If a prompt ever
 * genuinely needs an optional field, it should model it as a nullable value
 * instead, because a provider that omits keys and one that nulls them would
 * otherwise produce two different shapes for the same insight.
 */
function toStrictJsonSchema(schema: JsonSchema): Record<string, unknown> {
  const out: Record<string, unknown> = { type: schema.type };
  if (schema.description) out.description = schema.description;
  if (schema.enum) out.enum = schema.enum;

  if (schema.type === "object" && schema.properties) {
    out.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([k, v]) => [k, toStrictJsonSchema(v)])
    );
    out.required = Object.keys(schema.properties);
    out.additionalProperties = false;
  }
  if (schema.type === "array" && schema.items) {
    out.items = toStrictJsonSchema(schema.items);
  }
  return out;
}

/**
 * Gemini takes its own Schema shape: uppercase type names off the SDK's `Type`
 * enum, and no `additionalProperties` (it has no such concept — an unlisted
 * property simply isn't generated).
 */
function toGeminiSchema(schema: JsonSchema): GeminiSchema {
  const out: Record<string, unknown> = { type: schema.type.toUpperCase() };
  if (schema.description) out.description = schema.description;
  if (schema.enum) out.enum = schema.enum;

  if (schema.type === "object" && schema.properties) {
    out.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([k, v]) => [k, toGeminiSchema(v)])
    );
    out.required = schema.required ?? Object.keys(schema.properties);
  }
  if (schema.type === "array" && schema.items) {
    out.items = toGeminiSchema(schema.items);
  }
  return out as GeminiSchema;
}

// --- Retry ------------------------------------------------------------------

const MAX_ATTEMPTS = 3;

/**
 * All three SDKs surface an HTTP status on their error objects, so one
 * extractor covers them: Anthropic.APIError and OpenAI.APIError both carry
 * `.status`, and @google/genai carries `.status` too.
 */
function statusOf(err: unknown): number | undefined {
  const status = (err as { status?: number })?.status;
  return typeof status === "number" ? status : undefined;
}

function isRetryable(err: unknown): boolean {
  const status = statusOf(err);
  // 429 = rate limited, 5xx = provider-side. A 400 means our request is
  // malformed (usually the prompt exceeding the context window) and will fail
  // identically on every retry, so it must not burn attempts. A 401 means the
  // key is wrong — which, on a user's own key, is a thing to tell them rather
  // than retry three times first.
  return status === 429 || (status !== undefined && status >= 500);
}

/** A key that will never work as-is, so no backoff can rescue it. Surfaces to the user as "reconnect your key". */
export class LlmAuthError extends Error {}

// --- Providers --------------------------------------------------------------

type ProviderCall = (opts: {
  prompt: string;
  schema: JsonSchema;
  systemInstruction?: string;
  apiKey: string;
  model: string;
}) => Promise<{ text: string; tokensIn: number; tokensOut: number }>;

const callGemini: ProviderCall = async ({ prompt, schema, systemInstruction, apiKey, model }) => {
  const ai = new GoogleGenAI({ apiKey });
  const res = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: toGeminiSchema(schema),
      ...(systemInstruction ? { systemInstruction } : {}),
    },
  });
  return {
    text: res.text ?? "",
    tokensIn: res.usageMetadata?.promptTokenCount ?? 0,
    tokensOut: res.usageMetadata?.candidatesTokenCount ?? 0,
  };
};

const callOpenAI: ProviderCall = async ({ prompt, schema, systemInstruction, apiKey, model }) => {
  const client = new OpenAI({ apiKey });
  const res = await client.chat.completions.create({
    model,
    messages: [
      ...(systemInstruction ? [{ role: "system" as const, content: systemInstruction }] : []),
      { role: "user" as const, content: prompt },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "insight", strict: true, schema: toStrictJsonSchema(schema) },
    },
  });
  return {
    text: res.choices[0]?.message?.content ?? "",
    tokensIn: res.usage?.prompt_tokens ?? 0,
    tokensOut: res.usage?.completion_tokens ?? 0,
  };
};

const callAnthropic: ProviderCall = async ({ prompt, schema, systemInstruction, apiKey, model }) => {
  const client = new Anthropic({ apiKey });
  const res = await client.messages.create({
    model,
    max_tokens: 16000,
    ...(systemInstruction ? { system: systemInstruction } : {}),
    messages: [{ role: "user", content: prompt }],
    output_config: {
      // Structured output as a first-class request parameter, not a prefill or
      // a "reply with only JSON" instruction — the provider enforces the shape.
      format: { type: "json_schema", schema: toStrictJsonSchema(schema) },
      // These are background summarization jobs, not reasoning-hard problems,
      // and the reader is waiting on a queue rather than a stream. Medium is
      // the cost/quality balance point; thinking stays on (disabling it on
      // Opus-tier models degrades tool and format adherence).
      effort: "medium",
    },
  });

  // A safety refusal is a terminal outcome, not an error to retry: the same
  // prompt refuses identically every time.
  if (res.stop_reason === "refusal") {
    throw new LlmAuthError(
      `model declined to answer (${res.stop_details?.category ?? "unspecified"})`
    );
  }

  const text = res.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");

  return {
    text,
    tokensIn: res.usage.input_tokens,
    tokensOut: res.usage.output_tokens,
  };
};

const PROVIDER_CALLS: Record<LlmProvider, ProviderCall> = {
  gemini: callGemini,
  openai: callOpenAI,
  anthropic: callAnthropic,
};

// --- Entry point ------------------------------------------------------------

/**
 * One structured-output call. `schema` is enforced by the provider rather than
 * parsed hopefully out of prose, so a malformed shape is the provider's error,
 * not a downstream crash.
 *
 * Deliberately not streaming: every caller is a background worker writing a
 * row, and nothing renders token-by-token (ROADMAP.md's "no LLM call in a
 * request path" rule).
 */
export async function generateJson<T>(opts: {
  prompt: string;
  schema: JsonSchema;
  /** Steers tone/role. Kept separate from `prompt` so prompt-version hashing covers only the task text. */
  systemInstruction?: string;
  /** Whose key pays. Defaults to the deployment's own key. */
  credentials?: LlmCredentials;
  /** Overrides the credentials' model — used by the eval harness to run one prompt against two models. */
  model?: string;
}): Promise<LlmResult<T>> {
  const credentials = opts.credentials ?? appLlmCredentials();
  if (!credentials) {
    throw new Error(
      `No LLM API key is set — insight generation is disabled. Set one of ${Object.values(ENV_KEYS).join(", ")}. See .env.sample.`
    );
  }

  const { provider, apiKey } = credentials;
  const model = opts.model ?? credentials.model ?? DEFAULT_MODELS[provider];
  const call = PROVIDER_CALLS[provider];

  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const { text, tokensIn, tokensOut } = await call({
        prompt: opts.prompt,
        schema: opts.schema,
        systemInstruction: opts.systemInstruction,
        apiKey,
        model,
      });

      if (!text) throw new Error("model returned an empty response");
      return { data: JSON.parse(text) as T, provider, model, tokensIn, tokensOut };
    } catch (err) {
      lastErr = err;
      const status = statusOf(err);
      if (status === 401 || status === 403) {
        throw new LlmAuthError(
          `${provider} rejected the API key (${status}) — it may be revoked or lack access to ${model}`
        );
      }
      if (attempt === MAX_ATTEMPTS || !isRetryable(err)) throw err;
      // Exponential backoff. BullMQ retries the job too, but that re-runs the
      // whole diff fetch; absorbing a transient 429 here is much cheaper.
      await new Promise((r) => setTimeout(r, 2 ** attempt * 1000));
    }
  }
  throw lastErr;
}
