# Branchlume — the AI layer, as built

> This describes what exists, not what was planned. `ROADMAP.md` still sequences
> releases; this is the reference for how the AI features actually work.
>
> Also mirrored in Notion ("AI Feature Plan"), which additionally keeps the
> build log, the open decisions, and the bugs found along the way. This file is
> the one to trust for how the code behaves.

## 1. The rules that hold everywhere

Four constraints shape every feature below. Breaking one of them is a decision,
not an oversight, and the two places they are broken say so in the code.

1. **No LLM call in a request path.** Enqueue, generate in the worker, poll.
   *One exception:* `lib/ask.ts`, because asynchronous chat is not chat. It is
   paid for with bounds — authenticated, one in-flight per user, six a minute, a
   monthly quota, a 300-character cap, a stated `maxDuration`.
2. **`Repo.aiEnabled` gates anything that sends code to a provider.** Checked in
   the worker before a diff is fetched, not just before the call.
3. **Everything cites.** Uncitable output does not ship. Where the model returns
   citations, they are *validated* against the real set and dropped if unknown —
   see `break-risk.ts`, which drops an entire explanation that names a file it
   was never shown.
4. **Deterministic first.** Rules detect; the model explains. The model is never
   the sole detector of anything, and anything computed is free on every plan
   because it costs nothing to produce.

## 2. Shape of the pipeline

```
feature module            builds a prompt + JsonSchema
   └─ lib/insights.ts     runInsight: cache → allowance → credentials → generate → meter
        └─ lib/llm.ts     provider dispatch (Gemini / OpenAI / Anthropic), tier selection
```

- **`lib/llm.ts`** is the only place a provider is named. Prompts target a
  neutral `JsonSchema`, translated per provider at call time. This is what makes
  bring-your-own-key possible.
- **`lib/insights.ts`** owns the five steps every kind repeats, plus
  `KIND_TIERS` (which prompts justify a stronger model) and `evalMode` (the eval
  runner's read-nothing, charge-nobody, write-nothing path).
- **Feature modules** differ only in how they build a prompt. If a feature ever
  needs its own copy of the five steps, that is the bug — `digest.ts` had one and
  silently missed a model-tier change because of it.

### Caching

Every kind is keyed by something that changes exactly when the answer should:

| Kind | Keyed by | Regenerates when |
|---|---|---|
| digest | input hash | the window's commits change |
| branch story | `branch@headSha` | a new commit lands (not on a PR-body edit) |
| commit explain | the sha | never — a commit is immutable |
| why | hash of the **rendered evidence** | the chain improves as history fills in |
| compare | merge base + changed files | either side moves |
| architecture | hash of the milestone set | a new structural moment appears |
| break risk | branch + bands + signal codes | the signals change |
| ask | normalized question | never — same question, same answer |

The why-chain key is the rendered evidence *string*, not a summary of it, so
"the model would be asked something different" and "this is a different cache
entry" cannot drift apart. They did once.

## 3. The features

### Branch Story — `lib/branch-story.ts`
A branch's arc, and whether it drifted from what its PR said it would do. Reads
the diff, the PR description, and review bodies — the two things a diff cannot
contain. Feature 9 ("messy branch") is one schema field, not a second call.
Renders in the Story tab. **quality tier.**

### Commit drawer — `commit-explain.ts`, `commit-why.ts`, connected files
Three tabs on one commit.
- **What changed** — consequences, never a restatement of the message; a hedged
  reach band with a reason checkable against the file list. *fast tier.*
- **Why** — the chain is assembled in **SQL** and handed over; the model only
  narrates it and reports which nodes it used. Cited nodes render filled,
  uncited hollow. *quality tier.*
- **Connected files** — co-change history, entirely deterministic. Copy says
  "changed alongside", never "depends on", because the second is a claim the
  data cannot support.

### Unusual changes — `lib/anomalies.ts`
PRs far larger than their own repo's median. Baseline over all history, flagging
only the last 30 days. **No model at all** — the area breakdown is arithmetic.

### Attribution — `lib/agent-attribution.ts`, `attribution-passes.ts`
Who wrote it, where their work lands, and **how much of that is evidence**:
`verified` (a trailer or known identity), `inferred` (cadence — 5+ commits by
one author in 30 minutes), or unrecorded. Cadence is a property of a sequence,
so it runs as a pass after ingest, and only ever promotes `human → inferred`.

### Branch compare — `lib/branch-compare.ts`
Two compares against the merge base. Files touched on **both** sides are the
half that decides anything, so they are computed and free; the themed grouping
is generated. Wording is "changed on both sides", never "conflict".

### Ask — `lib/ask.ts`, `ask-retrieval.ts`
SQL and keyword retrieval over commit messages, PR bodies, reviews and paths —
no embeddings, per `ROADMAP.md` R4. Refusal is first-class twice: zero retrieved
rows answers without a model at all, and non-zero rows still allow "the evidence
does not cover this" with an empty citation list. **quality tier.**

### Architecture — `lib/architecture.ts`
Structural milestones computed first (container files, queue, cache, first
appearance of an area), then grouped into eras by the model. It cannot name a
component with no first commit. On demand, never scheduled. **quality tier.**

### Break risk — `lib/break-risk.ts`
Bands computed from rules; the model writes one hedged sentence per flagged
area and cannot raise a risk or promote a band. Signals render under every band
always — a band without its reasons is a number asking to be trusted.

## 4. Plans

`PLAN_LIMITS` in `lib/entitlements.ts` is the whole pricing model in one table.
Repo caps are in `lib/sync-limits.ts`.

| | Free | Pro — $15/user/month |
|---|---|---|
| Repos | 5 | 25 |
| Deterministic signals | All, unlimited | All, unlimited |
| Digests | 30/mo | Unlimited |
| Branch stories | 5/mo | Unlimited |
| Commit explanations | 10/mo | Unlimited |
| Branch compares | 3/mo | Unlimited |
| Why, Impact, Break risk, Architecture, Ask | Computed half only | Included |

Two rules worth knowing:

- **A user's own API key lifts the quotas but not the gates.** Quotas exist
  because inference costs money, so someone paying their own way should not be
  counted. Pro-only features are a tier boundary, not a cost one — if a key
  lifted both, Pro would buy nothing. One function: `ownKeyLifts`.
- **Pro-only features still show their computed half on free.** The evidence
  chain, the coupling counts, the risk bands. That half costs nothing to
  produce, so charging for it would be arbitrary, and it shows a free user
  exactly what they are missing.

Checked twice: at enqueue so the UI can refuse instantly, and in the worker
immediately before the call, which is the check that protects the bill.

## 5. Evals

```bash
npm run eval                    # all cases
npm run eval -- --only=why      # one kind, or an id substring
npm run eval -- --model=<id>    # one prompt set against another model
npm run eval -- --candidates    # thumbs-down verdicts waiting to become cases
```

Nine cases, each from a failure actually observed rather than invented. Exits
non-zero on any failure. The runner calls the **same** generators production
calls, in `evalMode`.

Assertions are strings and counts, never an LLM judge — a failing case is then a
fact rather than a second model's opinion. Refusal is detected structurally
where the schema provides it (an empty citation list) rather than by matching
prose, because prose varies by model and a marker list written against one
model mis-scored another's perfectly good refusal.

**When a case fails, three things could be wrong, and it is usually not the
prompt.** In order of what has actually happened here:

1. **The case has rotted.** The Redis refusal case broke because syncing PR
   bodies gave the history a real answer, making refusal wrong.
2. **The assertion is too narrow.** A refusal marker list written against Flash
   mis-scored a Pro refusal.
3. **The prompt regressed.** Real, and it does happen — banned words have leaked
   three times.

## 6. Known-soft

Honest about what is judgement rather than measurement:

- **Risk weights** are ordered by instinct. Nothing calibrated them. The
  feedback loop exists to fix this and needs real verdicts.
- **Free-tier quotas** are shaped to feel generous, not measured.
- **OpenAI and Anthropic paths** typecheck and follow current SDK docs but have
  never been run — there are no keys in the dev environment. Only Gemini is
  verified.
- **Cadence inference** fires on zero of this repo's commits by design. Its
  proof is six synthetic cases, not real data.
