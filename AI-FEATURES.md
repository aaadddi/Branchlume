# Branchlume — AI Feature Plan

> Companion to `ROADMAP.md`, not a replacement. The roadmap sequences *releases*
> (R0 deploy → R1 digest → R2 beta → R3 risk+launch → R4 platform). This document
> takes the 13 proposed AI features, says which are worth building, where each one
> lives in the UI, how it's computed, and which tier it belongs to.
>
> Also mirrored in Notion ("AI Feature Plan — 13 Features, Placement, and Tiering",
> under "AI Change Intelligence"). Keep this file as the version agents read.

## 1. The finding that changes the plan

More of these features are already half-built than they look.

- **`Insight` is already generic** over `subjectType` / `subjectKey` / `kind`, with
  `inputHash` dedupe and `promptVersion`. Nine of the thirteen features are just
  **new `InsightKind` values on that table** — no new AI architecture.
- **`generateBranchDigest()` (`lib/digest.ts`) already does** base→head diff, one
  Gemini call, citations, caching. Feature 1 (Branch Story) is roughly **70%
  shipped**.
- **`risk-signals.ts`, `change-chips.ts`, `change-category.ts` and
  `agent-attribution.ts`** already are the deterministic layer that features 6, 10
  and 11 largely consist of.

The rules that must survive everything below, all three from `ROADMAP.md`:

1. **No LLM call ever happens in a request path.** The UI reads rows.
2. **`Repo.aiEnabled` gates everything** that sends code to a provider.
3. **Every claim cites a SHA.** Uncitable output doesn't ship.

### The one real blocker

Nothing persists **which files a commit touched**. `api/repos/[id]/commits/chips`
fetches that on demand, and its header comment argues correctly that a
per-commit walk at sync time would multiply sync cost. But features 2, 3, 6 (area
breakdown), 11 and 13 all need file-level history *in Postgres*.

Also missing: **PR bodies and review comments** — named as inputs to features 1
and 2, and not synced at all today.

---

## 2. Phase 0 — the substrate

No new AI. Roughly a week. Everything after it gets cheap. **Do not start with
Branch Story.**

1. **`PrFile`** — populated inside the existing early-terminating PR walk in
   `lib/github-sync.ts` (add `files(first:100)` to a query already being made,
   only for the PRs that walk actually returns). PR-level file attribution answers
   most retrieval questions on its own.
2. **`CommitFile`** — written *opportunistically* from `getCommitDetail()`'s
   existing Redis cache (`lib/commit-detail.ts`). **Never a new per-commit walk** —
   that's the cost trap the chips route already documents. Backfills naturally as
   people browse.
3. **`PullRequest.body` + `PullRequestReview`** (author, state, body, submittedAt).
   Same walk, same page, near-zero extra cost.
4. **Extend `InsightKind`**: `branch_story`, `commit_explain`, `why`, `impact`,
   `compare`, `architecture`, `answer`. Replace the single
   `DIGEST_PROMPT_VERSION` constant with `PROMPT_VERSIONS: Record<InsightKind, number>`.
5. **Metering and entitlements** — `User.plan`, `AiUsage(userId, repoId, kind,
   month, calls, tokensIn/Out)`, `lib/entitlements.ts`. Checked **twice**: at
   enqueue (so the UI can say "3 of 5 left") and in the worker before the call
   (authoritative). Plus `Insight.costCents`, which R1 specified and didn't ship.
6. **`InsightFeedback`** (👍/👎 per insight). Ships with the *first* new kind, not
   after — it's the seed corn for R3's golden set, and the prompt count is about to
   go from one to nine.

**Gate:** file rows land for every synced PR. No UI change.

---

## 3. The 13 features

| # | Feature | Verdict | Where it lives | LLM cost | Tier |
|---|---|---|---|---|---|
| 1 | Branch Story | **Build first** — upgrade of `generateBranchDigest` | Branch card → right panel | 1 call, ~10–80k in | Free, metered |
| 9 | Explain this messy branch | **Fold into 1** — one extra schema field, same call, no extra cost | Same panel | none | Free |
| 7 | Commit explanation | Build | Commit drawer, tab 1 | cheapest call in the product | Free, metered |
| 11 | Test-coverage reasoning | Build — path-aware extension of `large-diff-no-tests` | Risk widget + commit drawer | **none** | Free |
| 10 | Anomaly detection | Build — deterministic percentiles; model writes one line only when a threshold trips | New dashboard widget | ~0 | Free |
| 6 | AI contribution analysis | Build — needs `CommitFile` for the area split | Upgrade the attribution widget | ~0 | Free |
| 8 | What changed between branches | Build — conflict detection is pure compare API, no model | Branch card menu | 1 call | Pro for the narrative |
| 2 | **Why did this change happen** | **Build second — the killer feature** | Commit drawer, tab 2 | ~5k in | Pro |
| 3 | Change impact | **Reshape** (§3.1) | Commit drawer, tab 3 | ~1k in | Pro |
| 4+13 | Repo memory + NL search | **Same feature.** One surface: *Ask* | Header input, not a tab | 10–30k per question | Pro, hard quota |
| 5 | Architecture evolution | **Defer + reshape**: on-demand, not periodic | `/repos/[id]/architecture` | 50k+ | Pro, late |
| 12 | What is likely to break | **Defer** — gate on the eval set existing | — | — | Pro, late |

### 3.1 Three reshapes

**Feature 3 — Impact.** "What could this affect" implies static analysis that isn't
possible without cloning and parsing the repo. Ship the honest version:
**historical coupling** from `CommitFile` — *"changed alongside
`api/middleware.ts` in 9 of the last 12 commits."* That's a fact, it's free, and
it's arguably more useful than an import graph. The model may name the areas; it
must never invent the edges.

**Feature 5 — Architecture evolution.** Best screenshot on the list, worst
effort-per-use ratio. A button, not a cron. Trigger candidates deterministically
(dependency manifest changes, new top-level dirs, new docker-compose services),
then one call renders the versions.

**Feature 12 — Break prediction.** Deferring is right; make the gate explicit:
*you cannot ship a predictive claim before you can measure how often it's wrong.*
Gated on the golden set, not on a date.

---

## 4. The visual system

What keeps 13 features from becoming 13 designs.

### 4.1 One component, one anatomy

Every AI block on the page is the same shape:

```
[eyebrow: kind · trust level]
Headline — one sentence, max 20 words
[chip: 8f42a] [chip: PR #42] [chip: auth.ts]   ← clickable, links to GitHub
› expandable detail (max 2 sentences — the digest prompt already enforces this)
────────────────────────────────────────────
gemini-2.5-flash · 2h ago · Regenerate
```

### 4.2 Three trust levels, visually distinct

The most important design decision here: features 3, 5 and 12 can destroy trust in
1, 2 and 7 if they look identical on the page.

| Level | What it is | Visual treatment | Features |
|---|---|---|---|
| **Computed** | Deterministic. A fact. | No AI marking at all. Stated plainly. | Risk flags, chips, coupling counts, test gaps, anomaly stats |
| **Explained** | Model over evidence you can point at | Solid left hairline in `--accent`. Citations mandatory. | Story, why, commit explanation, compare |
| **Inferred** | Model predicting | **Dashed** left hairline, amber label, hedged verbs. Always "worth reviewing", never "this is a bug". | Impact, break risk |

### 4.3 Reuse the spine that already exists

`components/timeline-list/` already draws a vertical rail with nodes and bezier
connectors. Extract it as `EvidenceSpine` and it serves three features unchanged:

- **Feature 1, branch journey:** Created → Webhook retry → Scheduler refactor →
  Database state → Reviewed → Merged
- **Feature 2, why chain:** PR #42 *"Replace session handling"* → commit 8f42a
  *"Add refresh token rotation"* → this commit *"Update auth middleware"*
- **Feature 5, architecture:** v1 → v2 → v3, each node expanding to a diagram

> **Assemble the why-chain in SQL and hand it to the model.** Never let the model
> pick its own evidence — it narrates a chain you built. That's the difference
> between "show the evidence" and a citation-shaped hallucination.

Two exceptions to the spine: Impact (3) is a **tree**. Anomaly (10) is a **single
comparison bar** — this PR against the repo median — not a chart.

### 4.4 Placement map

The repo tab bar was dropped in `a01e926`, so features attach to **existing
objects**, not new tabs:

- **Branch card** → **Story** opens in the right panel, replacing the commits
  panel — the same slot branch selection already retargets.
- **Branch card menu** → *Compare with main* (8).
- **Commit row** → a **drawer** with three lazily generated tabs: *What changed*
  (7) / *Why* (2) / *Connected files* (3).
- **Dashboard** → widgets, via the existing toggle system in
  `lib/dashboard-widgets.ts`. New *Unusual changes* widget (10); test gaps fold
  into the risk widget (11); the attribution widget gains the area breakdown (6).
- **Ask** (4+13) → a persistent input in the repo header, ⌘K-style. Not a tab.
- **Architecture** (5) → its own route, reached from the header. Pro, and late.

---

## 5. Free vs Pro

The gating axis that matches the actual cost structure: **deterministic is free
forever (it costs nothing); LLM is metered.**

| | Free | Pro — proposed ~$15/user/mo |
|---|---|---|
| Repos | 2 (keep `FREE_TIER_REPO_LIMIT`) | 10, then a Team tier |
| Deterministic signals | All, unlimited — risk flags, chips, test gaps, anomaly stats, attribution, coupling | Same |
| Digest | 24h, on demand | 24h / 7d / 30d, auto-generated on sync |
| Branch Story | 5 / month | Unmetered within a fair-use token budget |
| Commit explanation | 10 / month, on demand only | Unmetered within budget |
| Branch compare | Deterministic diff + conflict list, no narrative | Full narrative |
| Why-chain, Impact, Architecture | — | Included |
| Ask | — | Included, with a real quota (~200 questions/mo) |
| Delivery | In-app only | Email and Slack |
| Insight retention | 30 days | Unlimited, regenerate on demand |

Two notes:

- **Free has to include the aha or nobody converts.** That's why Branch Story and
  the digest are free-but-metered rather than locked. The quota converts people,
  not the paywall.
- **Consider a bring-your-own-key option.** The provider already sits behind one
  interface (`lib/llm.ts`), so letting a user paste their own Gemini key drops
  marginal cost to zero for the price-sensitive tier.

**Team tier, later:** org repos, seats, a shared `aiEnabled` admin control,
cross-repo Ask.

---

## 6. Build order

| Phase | Ships | Gate to advance |
|---|---|---|
| **0** | Substrate: `PrFile`, `CommitFile`, PR bodies + reviews, entitlements, feedback | File rows land for every synced PR. No UI change. |
| **A** | Branch Story (1+9), test-gap (11), area breakdown (6) | A story tells you something the commit list didn't |
| **B** | Commit explanation (7), anomaly (10), the commit drawer | The drawer is the thing you open by reflex |
| **C** | Why (2), coupling (3), compare (8) | Every why-answer's evidence chain survives being checked by hand |
| **D** | Ask (4+13), billing live | Someone pays |
| **E** | Architecture (5), break prediction (12) | The golden set exists and both score on it |

**The failure mode to watch:** phases A–C add **seven prompts** to a codebase that
has one today, with no eval harness. That's why `InsightFeedback` sits in Phase 0,
and why 12 waits for the golden set to be real.

---

## 7. Open decision

**Ask (4+13) is the first feature that fights the "no LLM in a request path"
rule.** Async chat is a bad product. Recommendation: carve an explicit, bounded
exception — authenticated, rate-limited, one in-flight request per user — rather
than pretend a chat can be a BullMQ job. Decide before Phase D starts, not during.
