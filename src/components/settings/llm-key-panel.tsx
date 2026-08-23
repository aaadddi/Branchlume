import { LLM_PROVIDERS, DEFAULT_MODELS, type LlmProvider } from "@/lib/llm";
import type { Plan } from "@/generated/prisma/client";
import type { MeteredKind } from "@/lib/entitlements";

const PROVIDER_LABELS: Record<LlmProvider, string> = {
  gemini: "Google Gemini",
  openai: "OpenAI",
  anthropic: "Anthropic",
};

const PROVIDER_KEY_URLS: Record<LlmProvider, string> = {
  gemini: "https://aistudio.google.com/apikey",
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://console.anthropic.com/settings/keys",
};

/** Names the reader would recognize, not the enum values the code uses. */
const KIND_LABELS: Record<MeteredKind, string> = {
  digest: "Summaries",
  branch_story: "Branch stories",
  commit_explain: "Commit explanations",
  compare: "Branch comparisons",
  why: "Why this changed",
  impact: "Change impact",
  break_risk: "Break risk",
  architecture: "Architecture evolution",
  answer: "Ask this repo",
};

export type StoredKey = {
  provider: string;
  keyHint: string;
  model: string | null;
  lastError: string | null;
} | null;

export function LlmKeyPanel({
  storedKey,
  plan,
  usage,
  saveAction,
  removeAction,
}: {
  storedKey: StoredKey;
  plan: Plan;
  usage: Array<{ kind: MeteredKind; used: number; limit: number | null }>;
  saveAction: (formData: FormData) => void;
  removeAction: () => void;
}) {
  const working = storedKey && !storedKey.lastError;

  return (
    <>
      <section className="mb-4 rounded-xl border border-border bg-surface p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold">Plan</h2>
            <p className="mt-1 text-sm text-muted">
              {plan === "pro"
                ? "Every AI feature is included, with no monthly call limits."
                : "Signals computed from your history — risk flags, change categories, test gaps — are unlimited on every plan. Only features that call a model are counted."}
            </p>
          </div>
          <span
            className="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium capitalize"
            style={{
              backgroundColor: plan === "pro" ? "var(--accent-soft)" : "var(--surface-sunken)",
              color: plan === "pro" ? "var(--accent-ink)" : "var(--muted)",
            }}
          >
            {plan}
          </span>
        </div>

        {/* What you can use, then what you can't — rather than METERED_KINDS
            order, which interleaves the two and makes the plan unscannable. */}
        <dl className="mt-4 grid gap-x-6 gap-y-2 border-t border-border pt-4 text-sm sm:grid-cols-2">
          {[...usage]
            .sort((a, b) => Number(a.limit === 0) - Number(b.limit === 0))
            .map(({ kind, used, limit }) => (
              <div key={kind} className="flex items-baseline justify-between gap-3">
                <dt className={limit === 0 ? "text-muted-faint" : "text-muted"}>{KIND_LABELS[kind]}</dt>
                <dd className="tabular-nums text-xs">
                  {limit === null ? (
                    <span style={{ color: "var(--success)" }}>Unlimited</span>
                  ) : limit === 0 ? (
                    <span className="text-muted-faint">Pro only</span>
                  ) : (
                    <span style={{ color: used >= limit ? "var(--danger)" : "var(--muted)" }}>
                      {used} / {limit} this month
                    </span>
                  )}
                </dd>
              </div>
            ))}
        </dl>
      </section>

      <section className="mb-4 rounded-xl border border-border bg-surface p-5">
        <h2 className="text-sm font-semibold">Your own API key</h2>
        <p className="mt-1 text-sm text-muted">
          Add a key and Branchlume runs your summaries on your account instead of ours — which lifts the
          monthly limits above, since you&apos;re paying for the model. Pro-only features stay on Pro.
        </p>

        {working && (
          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
            style={{ backgroundColor: "var(--success-soft)" }}
          >
            <div className="text-sm">
              <span className="font-medium">{PROVIDER_LABELS[storedKey.provider as LlmProvider] ?? storedKey.provider}</span>
              <span className="ml-2 font-mono text-xs text-muted">••••{storedKey.keyHint}</span>
              <p className="mt-0.5 text-xs text-muted">
                Model: {storedKey.model ?? DEFAULT_MODELS[storedKey.provider as LlmProvider] ?? "default"}
              </p>
            </div>
            <form action={removeAction}>
              <button
                type="submit"
                className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
              >
                Remove key
              </button>
            </form>
          </div>
        )}

        {storedKey?.lastError && (
          <div
            className="mt-4 rounded-lg border p-3 text-sm"
            style={{ borderColor: "var(--danger)", backgroundColor: "var(--danger-soft)" }}
          >
            <p className="font-medium" style={{ color: "var(--danger)" }}>
              Your {PROVIDER_LABELS[storedKey.provider as LlmProvider] ?? storedKey.provider} key stopped working
            </p>
            <p className="mt-1 text-xs text-muted">{storedKey.lastError}</p>
            <p className="mt-1 text-xs text-muted">
              Summaries are running on Branchlume&apos;s key and counting against your monthly limits until you
              replace it.
            </p>
          </div>
        )}

        <form action={saveAction} className="mt-4 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="llm-provider" className="text-xs font-medium text-muted">
              Provider
            </label>
            <select
              id="llm-provider"
              name="provider"
              defaultValue={storedKey?.provider ?? "gemini"}
              className="rounded-lg border border-border bg-background px-3 py-2 text-sm"
            >
              {LLM_PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_LABELS[p]}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="llm-key" className="text-xs font-medium text-muted">
              API key
            </label>
            <input
              id="llm-key"
              name="apiKey"
              type="password"
              required
              autoComplete="off"
              placeholder={working ? "Enter a new key to replace the stored one" : "Paste your key"}
              className="rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm"
            />
            <p className="text-xs text-muted-faint">
              Get one from{" "}
              {LLM_PROVIDERS.map((p, i) => (
                <span key={p}>
                  {i > 0 && " · "}
                  <a
                    href={PROVIDER_KEY_URLS[p]}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="underline hover:text-accent-ink dark:hover:text-accent"
                  >
                    {PROVIDER_LABELS[p]}
                  </a>
                </span>
              ))}
            </p>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="llm-model" className="text-xs font-medium text-muted">
              Model <span className="text-muted-faint">(optional)</span>
            </label>
            <input
              id="llm-model"
              name="model"
              type="text"
              defaultValue={storedKey?.model ?? ""}
              placeholder="Leave blank for the provider's default"
              className="rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm"
            />
          </div>

          <button
            type="submit"
            className="self-start rounded-lg px-3 py-2 text-sm font-medium text-white"
            style={{ backgroundColor: "var(--accent)" }}
          >
            {working ? "Replace key" : "Save key"}
          </button>
        </form>

        <p className="mt-4 border-t border-border pt-3 text-xs text-muted-faint">
          Your key is stored encrypted, used only to generate your own insights, and never shown again after
          you save it. Removing it switches you back to Branchlume&apos;s key and the limits above.
        </p>
      </section>
    </>
  );
}
