// The single place this app talks to a model provider. Everything else calls
// generateJson() — provider details, cost accounting, and retry policy stay
// here, so swapping providers or A/B-ing two models against one prompt (the
// eval harness in R3) touches one file.
//
// Relative .ts imports, not @/ aliases: this is reachable from the standalone
// worker (plain `node`, no path-alias resolution). Same rule as lib/queue.ts.
import { GoogleGenAI, type Schema } from "@google/genai";

// Flash tier for everything in R1 — per-unit summarization is exactly what it
// is good at, and at one user the cost difference is academic. Promote
// individual call sites to Pro only where output quality visibly demands it
// (ROADMAP.md R1). Overridable so a model rename doesn't need a deploy.
export const DEFAULT_MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

let client: GoogleGenAI | null = null;

/** Lazy so importing this module doesn't require a key — the app boots fine with AI disabled. */
function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set — cannot generate insights. See .env.sample.");
  }
  client ??= new GoogleGenAI({ apiKey });
  return client;
}

/** Whether AI features can run at all. Callers use this to degrade rather than throw. */
export function isLlmConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

export type LlmResult<T> = {
  data: T;
  model: string;
  tokensIn: number;
  tokensOut: number;
};

const MAX_ATTEMPTS = 3;

function isRetryable(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  // 429 = rate limited, 5xx = provider-side. A 400 means our request is
  // malformed (usually the prompt exceeding the context window) and will fail
  // identically on every retry, so it must not burn attempts.
  return status === 429 || (typeof status === "number" && status >= 500);
}

/**
 * One structured-output call. `schema` is enforced by the provider via
 * responseSchema rather than parsed hopefully out of prose, so a malformed
 * shape is the provider's error, not a downstream crash.
 *
 * Deliberately not streaming: every caller is a background worker writing a
 * row, and nothing renders token-by-token (ROADMAP.md's "no LLM call in a
 * request path" rule).
 */
export async function generateJson<T>(opts: {
  prompt: string;
  schema: Schema;
  model?: string;
  /** Steers tone/role. Kept separate from `prompt` so prompt-version hashing covers only the task text. */
  systemInstruction?: string;
}): Promise<LlmResult<T>> {
  const model = opts.model ?? DEFAULT_MODEL;
  const ai = getClient();

  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await ai.models.generateContent({
        model,
        contents: opts.prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: opts.schema,
          ...(opts.systemInstruction ? { systemInstruction: opts.systemInstruction } : {}),
        },
      });

      const text = res.text;
      if (!text) throw new Error("model returned an empty response");

      return {
        data: JSON.parse(text) as T,
        model,
        tokensIn: res.usageMetadata?.promptTokenCount ?? 0,
        tokensOut: res.usageMetadata?.candidatesTokenCount ?? 0,
      };
    } catch (err) {
      lastErr = err;
      if (attempt === MAX_ATTEMPTS || !isRetryable(err)) throw err;
      // Exponential backoff. BullMQ retries the job too, but that re-runs the
      // whole diff fetch; absorbing a transient 429 here is much cheaper.
      await new Promise((r) => setTimeout(r, 2 ** attempt * 1000));
    }
  }
  throw lastErr;
}
