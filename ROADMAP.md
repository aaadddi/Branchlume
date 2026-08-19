# Branchlume — Ship Plan

> Supersedes `plan.md`. Nothing is live yet: the app runs only on localhost,
> against one private repo, with one user. So this is sequenced as **releases**,
> not features — each one has an audience, a definition of done, and a gate that
> must pass before the next begins.
>
> AI provider: **Gemini** (see §2 for what that changes).

## 1. The thesis

Code is now written faster than it can be read. An agent runs overnight and
lands 45 commits across 60 files; the human who owns that repo wakes up with no
practical way to know what happened. Reading 45 diffs isn't the job. Knowing
*what changed, what matters, and what might break* is the job.

**Branchlume answers one question: "what happened while I wasn't looking?"**

The timeline, changelog, contributors, and widgets already built become
supporting evidence for that answer, not the product.

### Why this slot

The obvious AI-code product is a PR reviewer that comments inline. Crowded, and
the incumbents own the pre-merge moment. Branchlume's asset is different:
**normalized history across every repo a user owns** — retrospective and
cross-repo. Pre-merge reviewers make agent output *mergeable*; Branchlume makes
agent output *comprehensible after the fact*.

### The one metric

Does someone open Branchlume the morning after an agent run and leave knowing
something they didn't know? Every release below is gated on that.

---

## 2. Gemini: what the choice actually changes

Using Gemini instead of Anthropic is fine for this product, and in two ways it's
actively better for the current situation. But it moves one risk from "manage
later" to "decide before anyone else's code touches it."

**What gets easier:**

- **The free tier covers all of R1.** At one user on their own repos, digest
  generation costs approximately nothing. Pre-revenue, that matters.
- **The 1M-token context window changes the architecture.** The map-reduce
  design (summarize each PR, then summarize the summaries) exists to work around
  small context windows. A night of agent commits — even 45 of them — usually
  fits in one Gemini call *whole*. So: **build R1 as a single-call digest.**
  Map-reduce becomes a cost optimization to add in R2 when volume justifies it,
  not day-one architecture. That is a meaningful simplification, and it's the
  main reason this choice is a good one rather than merely a convenient one.
- **Structured output via `responseSchema`** — a real JSON schema on the request,
  not prompt-and-hope parsing. Use it for every insight call.

**What gets harder — the one thing to get right:**

> **The Gemini API's free tier uses submitted data to improve Google's products.
> The paid tier does not.** For a product whose entire input is other people's
> private source code, that is a hard gate, not a footnote.

Concretely:

- Free-tier AI Studio key is fine for **R0 and R1**, because the only code going
  through it is your own, from repos you choose.
- **Before a single other person's repo is processed, move to a paid-tier key**
  (or Vertex AI, which additionally gives region control and enterprise data
  terms). This is a **release gate on R2**, listed there.
- Free-tier rate limits are low enough that they will throttle a multi-user
  beta anyway — so the gate is also the practical requirement.

**Implementation notes:**

- SDK: `@google/genai` (the current unified Google Gen AI SDK — not the older
  `@google/generative-ai`). Confirm current model IDs at build time rather than
  hardcoding from memory.
- Model tiering: **Flash** for per-unit summaries and classification, **Pro** for
  the digest and risk verdicts. Start with Flash for everything in R1 and only
  promote calls to Pro where quality visibly demands it.
- Gemini's context caching has different economics from Anthropic's prompt
  caching (explicit caches, minimum token thresholds). Don't design around it in
  R1; revisit in R2 when there's real volume to measure.
- Keep the provider behind a single interface (`lib/llm.ts`). Not because a
  switch is planned, but because the eval harness in R3 needs to run the same
  prompts against two models to tell prompt regressions from model regressions.

---

## 3. Where things actually stand

### Product code — strong

Sync worker, GitHub App with private-repo installation tokens, normalized event
history, PR/issue snapshots, branch spines, timeline UI, changelog, contributors,
dashboard widget system, webhook handlers, activity-tiered resync scheduler.

### Shipping readiness — nothing

| Needed to be live | State |
|---|---|
| Hosting for the Next.js app | None. No deploy config of any kind — no `vercel.json`, `fly.toml`, or platform files |
| Hosting for the sync worker | `Dockerfile.worker` exists and is well-built, but is only ever run locally |
| Managed Postgres + Redis | `docker-compose.yml` is local-only |
| Migrations on deploy | No `prisma migrate deploy` step anywhere |
| GitHub App in production | Dev-only callback/webhook URLs; not subscribed to its PR/review/CI events; needs a public install page |
| CI | None — no `.github/` at all |
| Tests | No framework, no test script |
| Error monitoring | None |
| `trustHost` / `AUTH_URL` for NextAuth behind a proxy | Not set — a common first-deploy failure |

### The AI layer — not started

No LLM SDK, no key, no diff ingestion, no cost accounting. **Every table is
metadata.** Commit *messages* are synced; diffs never are. That last point is the
single biggest technical gap: summarizing commit messages alone yields a prettier
commit log, not insight — and agent-written messages are already decent, so
there's no lift there. The value is in what the message doesn't say.

---

## 4. Releases

### R0 — Get what exists onto the internet *(no AI)*

**Audience: you. Not a launch — a private deploy, no announcement.**

This is first, and it is not a detour. The app is fully built and running
nowhere. Deploying surfaces a pile of infrastructure problems (secrets,
migrations, proxy headers, worker lifecycle, webhook delivery) that are far
worse to debug simultaneously with a brand-new LLM pipeline. It also produces
the thing R1 needs most: **a real production database with live data flowing
into it.**

Ship:

- **Pick one platform and put everything on it.** Recommended: **Railway** — web
  service + worker service + managed Postgres + managed Redis on one bill, with
  Dockerfile support. Fly.io is the alternative if you want more control. Avoid
  the Vercel + Neon + Upstash + separate-worker-host split for now: four vendors
  to debug on day one, and Vercel can't host the long-running worker anyway.
- **A Dockerfile for the web app.** `Dockerfile.worker` covers only the worker.
  Note the constraint it documents: the worker needs **Node 26** (native TS
  execution, no build step) — confirm the platform offers it.
- **`prisma migrate deploy` as a release step**, not a manual action.
- **Production secrets.** Watch `GITHUB_APP_PRIVATE_KEY` specifically — it's
  stored with literal `\n` escapes and unescaped at load (`lib/github-app.ts`);
  most secret managers will mangle this on the first try.
- **`trustHost: true` / `AUTH_URL`** in `auth.ts` for NextAuth behind the
  platform's proxy.
- **GitHub App + OAuth App production URLs** — callback, setup, and webhook URLs
  off localhost and onto the real domain.
- **Subscribe the live GitHub App to `pull_request`, `pull_request_review`, and
  `check_suite`.** The handlers already exist in `lib/github-webhooks.ts` and are
  listening; without the subscription they never fire, and every later digest
  would be built on data that last refreshed at the previous push. *(This is the
  one item carried over from `plan.md`'s Phase 1.5 that was never done — the
  rest of that phase turned out to be built already.)*
- **Minimum viable observability**: platform logs, an uptime check against the
  existing `/api/health`, and error reporting (Sentry, or platform-native — do
  not build anything custom).
- **Minimum viable CI**: one GitHub Actions workflow running `npm run lint` and
  `next build` on PRs. That's the whole bar for now.

**Gate to R1:** the app has been live for a week, syncing your real repos
unattended, and you haven't had to SSH in to fix it.

**Explicitly not in R0:** custom domains beyond one, billing, onboarding polish,
the landing-page rewrite, any AI.

---

### R1 — The Overnight Digest, private alpha

**Audience: you, on your own repos. Still no announcement.**

The narrowest thing that proves the thesis. Resist every urge to widen it.

Ship:

- **`lib/llm.ts`** — Gemini client: model selection, `responseSchema` structured
  output, retry/backoff, and per-call token + cost logging from the very first
  call. Mirror the shape of `getOctokit()`.
- **`lib/diffs.ts`** — diff ingestion, the backbone everything later depends on.
  Two paths, both needed:
  - *PR-based*: `GET /pulls/{n}/files` — the semantic unit, fewest calls.
  - *Push-based*: the compare API over a commit range. This is what agents
    actually do when they push straight to a branch, so it can't be the
    afterthought. Extends the existing `branch-commits` Redis cache pattern
    (cached forever — merged diffs are immutable).
  - Filter at fetch time: skip lockfiles, `dist/`, generated and vendored dirs,
    minified and binary files. Per-file and per-diff byte caps, with explicit
    truncation markers the prompt can see.
- **An `insight` BullMQ queue** — separate from `repo-sync`, with its own
  concurrency and retry policy. An LLM failure must never wedge a repo sync.
- **Single-call digest generation.** Given a repo and a window: fetch the
  window's diffs, send one Gemini call with a JSON schema, store the result.
  Cluster commits into ~5 *narratives* — by touched-path overlap, branch, PR,
  and temporal burst — rather than emitting one line per commit. Forty-five
  one-line summaries is still forty-five things to read; five narratives is a
  briefing. **Group first, summarize second** — that's the mechanism the whole
  product rests on.
- **One digest card at the top of `/dashboard`.** Reads a pre-computed row.
- **Citations, from the first version.** Every narrative stores and links the
  SHAs, PR numbers, and file paths it came from. An unverifiable summary of code
  you didn't read is worse than nothing — it manufactures exactly the false
  confidence this product exists to remove.

Schema:

```
Insight     repoId, subjectType(commit|pr|window|repo), subjectKey, kind,
            promptVersion, model, body Json, inputHash, tokensIn/Out, costCents
            @@unique([repoId, subjectType, subjectKey, kind, promptVersion])
Digest      repoId, userId?, windowStart, windowEnd, body Json
RepoRead    userId, repoId, lastReadAt        -- "since you last looked"
```

`inputHash` makes re-runs free and makes prompt changes explicitly versioned
rather than silently divergent.

**The hard rule, from here on: no LLM call ever happens in a request path.** The
UI only reads rows. If a digest isn't ready it says "generating" — it never
blocks, and the user never pays latency for a token stream.

**Gate to R2 — the real one:** for a week, after real agent runs on your own
repos, the digest tells you something you did not already know. If it doesn't,
**do not proceed** — fix the clustering and the prompt, or reconsider the
premise. No amount of risk scoring, attribution, or chat rescues a digest that
isn't worth reading.

**Explicitly not in R1:** map-reduce, risk scoring, agent attribution, email,
multi-repo digests, the `RepoRead` watermark (fixed 24h window is fine here).

---

### R2 — Closed beta

**Audience: 10–20 people you can talk to directly.**

The first release where other people's code enters the system, which is what
makes the privacy gate real.

**Release gates — all three, before the first outside repo syncs:**

1. **Paid-tier Gemini key** (or Vertex AI). Non-negotiable, per §2.
2. **Per-repo AI opt-in** — `Repo.aiEnabled`, default off, plus
   `aiExcludePaths[]`. Nobody's private code gets processed by default.
3. **A rewritten `/security` page** stating plainly what leaves the system, to
   whom, and under what data terms. The page already makes explicit claims about
   data handling; sending source code to a model provider is a materially bigger
   claim and it will be the first thing a serious user asks about.

Ship:

- **Cost guardrails** — per-repo and per-user daily token budgets, enforced in
  the worker *before* the call. The existing `FREE_TIER_REPO_LIMIT` of 2 is
  already a useful blunt cap; keep it through beta.
- **Agent attribution** — classify each commit's author as human / agent / bot
  from `Co-Authored-By` trailers (Claude Code stamps one), committer identity
  (`github-actions[bot]`, Copilot, Cursor, Devin), and burst cadence. Store as
  `Event.authorKind` + `agentName`.
  - Unlocks **agent share** trending, and **review coverage of agent work** —
    *"38 of 45 agent commits merged with no human review"* — which is computable
    today from `PullRequest.reviewDecision` alone.
  - This is the cheapest phase on the list (classification over data already
    synced) and the most differentiated. It is also the screenshot that explains
    the entire product, which is why it lands before risk scoring.
- **The `RepoRead` watermark** — "since you last looked" instead of a fixed
  window. This is what turns a report into a habit, and it only matters once
  people other than you are opening the app.
- **Onboarding that works unattended** — someone connects GitHub, picks a repo,
  and gets a digest without you in the loop.
- **Map-reduce, if and only if cost data says so.** Per-PR summaries cached by
  `inputHash` forever, digests summarizing summaries. R1's logging tells you
  whether this is needed yet.

**Gate to R3:** beta users open it unprompted in week two.

---

### R3 — Risk, and public launch

**Audience: everyone.**

Ship:

- **Deterministic risk signals** — computed on every sync, no LLM, no cost:
  schema migrations (especially drop/rename/not-null-without-default), auth and
  crypto paths, CI and deploy config, a deleted test file, a large diff with zero
  test changes, dependency and lockfile changes, removed error handling, and
  repeat churn on already-hot files. Stored as `RiskSignal` rows.
- **LLM explanation over flagged diffs only** — the model reads only what a rule
  already flagged and turns it into a concrete failure statement: *"this
  migration drops `repos.legacy_token`, still read in `lib/user-github.ts:88`."*
  Rules give recall and cost control; the model gives precision and explanation.
  **The model is never the sole detector** — that keeps behavior debuggable and
  avoids silent misses.
- This upgrades the existing `needs_attention` widget from "PR has failing
  checks" (GitHub already told you that) to "here's what's likely to bite you."
- **Daily digest email.** The highest-leverage retention mechanism on this list —
  the insight has to reach people where they already are. Hangs off the existing
  tiered resync scheduler.
- **Landing page rewrite.** It still sells a branch timeline. Post-pivot the
  timeline is evidence, not the pitch — it answers "show me" after the digest has
  answered "what."
- **Pricing and real quotas**, replacing `FREE_TIER_REPO_LIMIT`. LLM spend now
  scales with exactly the users you most want.
- **The eval golden set** — ~20 hand-written (repo, window, expected summary)
  triples, run on every prompt change, plus thumbs up/down per insight feeding
  it. Without this, prompt edits are vibes and quality drifts in whichever
  direction the last edit pushed. This is also where the `lib/llm.ts` provider
  seam earns itself: running the same prompts against two models separates a
  prompt regression from a model regression.

---

### R4 — After launch

- **Ask your repo** — a tool-calling agent over the existing Postgres schema
  (`search_commits`, `get_pr`, `get_diff`, `list_risk_signals`, `get_digest`).
  Not embeddings, not a vector store: the data is structured, bounded, and
  already indexed, so SQL retrieval is more accurate and far cheaper. Revisit
  vectors only if free-text search over diff bodies becomes the real bottleneck.
- **Slack delivery** — a morning post per repo or per org.
- **AI-written release notes** — replace `groupByRelease()`'s output with
  narrative notes between tags. Near-free by this point, and it's the shareable
  artifact that pulls a user's teammates in.

---

## 5. Sequencing at a glance

| | Audience | Proves | Gate to advance |
|---|---|---|---|
| **R0** | You | It stays up | A week live, unattended |
| **R1** | You | The digest is worth reading | It tells you something you didn't know |
| **R2** | 10–20 invited | Someone else cares | They open it unprompted in week two |
| **R3** | Public | It's a product | — |
| **R4** | Public | It's a platform | — |

The two places this most plausibly goes wrong:

1. **Skipping R0** and building the LLM pipeline against localhost. Then the
   first deploy has to debug infrastructure and a new AI pipeline at once.
2. **Widening R1.** Risk scoring and attribution are more fun to build than
   clustering-and-prompting, and both will feel urgent. Neither saves a digest
   that isn't worth reading.

## 6. Explicitly not building (yet)

- **An inline PR review bot** — crowded, incumbent-owned, and it fights on their
  turf instead of the retrospective ground where the history archive is a real
  advantage.
- **Vector search / embeddings** — premature, see R4.
- **IDE extension, self-hosting, on-prem models** — answers to demand nobody has
  demonstrated.
