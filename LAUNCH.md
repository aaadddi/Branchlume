# Branchlume v1 — Launch Plan

> Everything that must be true before Branchlume is public. `ROADMAP.md` owns
> *sequencing* (releases R0–R4); this doc owns *completeness* — infra, features,
> security, pricing, and launch mechanics. **v1 = R3** in that plan: the first
> public launch, with the digest, agent attribution, and risk signals.
>
> Replaces the pre-pivot v1 Launch Plan, which was written for the GitHub
> analytics product and recommended a stack that no longer fits (see §3).

## 1. What v1 is — and isn't

**v1 is:** a signed-in user connects GitHub, picks repos, and gets a daily
plain-English digest of what changed — with agent-vs-human attribution and
flagged risky changes — in the app and by email.

**v1 is not:** a chat interface, a Slack app, a PR review bot, or a team
product. All deferred to R4 (see `ROADMAP.md`).

**The launch bar:** a stranger signs up, connects a repo, and gets a digest
worth reading, without you touching anything.

---

## 2. Merge debt — do this first

Seven branches of finished work are sitting unmerged, all from the last day:

| Branch | What's stranded there |
|---|---|
| `feat/pr-only-webhook-refresh` | Lightweight PR-only refresh for review/CI webhooks |
| `feat/branch-ahead-behind-main` | "How far behind main" on open branches |
| `feat/repo-page-summary-cards` | Repo page summary cards |
| `feat/repo-page-icon-badge-stats` | Icon-badge stat tiles |
| `feat/sync-author-avatar-urls` | Author avatar sync |
| `fix/resync-schedule-too-coarse` | Resync cadence fix for active repos |
| `feat/dashboard-date-filter` | Dashboard date range filter (current branch) |

This is worth naming as its own problem, not a footnote. It already caused a
concrete failure: the planning docs disagreed about whether the PR-only refresh
existed, because it *does* exist — on a branch nobody merged. **Any plan built
against `main` is currently wrong about the state of the product.**

- [ ] Merge or explicitly close all seven, in dependency order
- [ ] Adopt a rule: a branch merges or dies within ~a day. Long-lived branches
      make the codebase unknowable, which is precisely the problem this product
      exists to solve

---

## 3. Infrastructure

### The stack decision

**Recommendation: one platform — Railway (or Fly.io). Not the four-vendor split.**

This reverses the pre-pivot launch plan, which recommended Vercel + Neon +
Upstash + a separate worker host. That reasoning was sound *for a read-heavy
analytics app* where the web tier did most of the work. The AI pipeline inverts
that: diff fetching, LLM calls, clustering, and digest generation all live in the
**worker**, which is exactly what serverless can't host. Once the center of
gravity is a long-running process, splitting the web tier onto a serverless
platform buys edge latency you don't need and costs you four dashboards, four
bills, and a connection-pooling problem you'd otherwise never have.

| Piece | Choice | Notes |
|---|---|---|
| Web (Next.js) | Railway service | Persistent Node server — no function timeouts, no cold starts, no pooling workarounds |
| Worker | Railway service, `Dockerfile.worker` | **Always-on, never scale-to-zero** — a queue consumer that scales to zero stops consuming |
| Postgres | Railway managed | Verify backup retention and *test a restore* |
| Redis | Railway managed | Persistence on — BullMQ state lives here |
| DNS / TLS | Platform-managed on a real domain | — |

Take Fly.io instead if you want regional control or already know it. The point is
**one platform**, not which one.

### Deploy pipeline

- [ ] Dockerfile for the **web app** (only the worker has one today)
- [ ] `prisma migrate deploy` as an automatic release step, not a manual action
- [ ] Node 26 confirmed available — the worker runs TypeScript directly via
      native type-stripping, with no build step (documented in `Dockerfile.worker`)
- [ ] Rollback path: know how to redeploy the previous image before you need to
- [ ] GitHub Actions CI: `npm run lint` + `next build` on every PR

### Configuration

- [ ] All secrets as real env vars — never a committed `.env`
- [ ] **`GITHUB_APP_PRIVATE_KEY`** — stored with literal `\n` escapes, unescaped
      at load (`lib/github-app.ts`). Most secret managers mangle this on the
      first attempt; verify it parses in production, don't assume
- [ ] **`trustHost: true` / `AUTH_URL`** in `auth.ts` — NextAuth behind a
      platform proxy fails without it, and the failure is confusing
- [ ] `assertRequiredEnv()` already fails fast at boot on the five required vars
      (`lib/env-check.ts`) — good, keep it and add `GEMINI_API_KEY` to the list
      once AI is non-optional

### GitHub apps

- [ ] OAuth App callback → production domain
- [ ] GitHub App callback, setup, and webhook URLs → production domain
- [ ] **Subscribe the App to `pull_request`, `pull_request_review`,
      `check_suite`** — handlers exist and are listening; without the
      subscription they never fire
- [ ] App set to installable by "Any account" (per `.env.sample`, already is)
- [ ] Privacy policy URL — **required** on a public GitHub App (see §6)
- [ ] Permissions stay read-only. Any write scope is a separate trust decision,
      not a launch item
- [ ] Re-verify the reported "Connect GitHub doesn't redirect back" bug from the
      pre-pivot plan — never root-caused, and it's the literal first action a
      new visitor takes

### Data safety

- [ ] Automated Postgres backups **plus one tested restore.** An untested backup
      is not a backup
- [ ] Redis persistence enabled — if Redis is wiped, in-flight jobs are lost.
      The resync-scan poller is the existing safety net, so this degrades rather
      than corrupts, but know that before it happens
- [ ] One worker replica at launch. The Redis sync lock (`lib/queue.ts`) would
      mostly tolerate more, but multi-replica coordination is untested — don't
      debug it during launch week

---

## 4. Features that must be in v1

**Core loop**

- [ ] Daily digest per repo, clustered into narratives, with citations
- [ ] Digest card on the dashboard, reading pre-computed rows
- [ ] "Since you last looked" watermark (`RepoRead`)
- [ ] Agent attribution — human / agent / bot, with agent share and review
      coverage of agent work
- [ ] Deterministic risk signals + LLM explanation over flagged diffs only
- [ ] Digest email

**Table stakes that don't exist yet**

- [ ] **Account and data deletion.** A user must be able to delete their account
      and have their data actually removed. Repo release on App uninstall exists
      (`releaseRepo`); whole-account deletion does not. This is both a trust
      requirement and, for EU users, a legal one
- [ ] **Per-repo AI opt-in** (`Repo.aiEnabled`, default off) + `aiExcludePaths[]`
- [ ] **Onboarding that works unattended** — connect, pick a repo, wait, get a
      digest. Including the empty state: what a user sees in the minutes before
      their first sync finishes
- [ ] Landing page rewritten around the digest, not the timeline
- [ ] `/security` page rewritten for the AI data flow (§6)

**Explicitly deferred to v1.1** — none of these stop a real user having a
working experience: Redis caching for `/timeline`, CDN edge caching, cache
warming, author filtering, repo rename/visibility-change detection, force-push
reconciliation, structured logging beyond `console.log`, multi-replica workers.

---

## 5. AI operations

- [ ] **Paid-tier Gemini key** (or Vertex AI) before any outside repo is
      processed — the free tier's data is used to improve Google's products,
      which is disqualifying for other people's private source code
- [ ] Per-repo and per-user **daily token budgets**, enforced in the worker
      *before* the call
- [ ] **A global daily spend kill-switch.** A retry loop against an LLM API is a
      bill, not just an error. This is the single cheapest piece of insurance on
      this list
- [ ] Cost logged per call from day one; a daily spend figure you can actually
      look at
- [ ] Diff filtering and byte caps live (lockfiles, generated dirs, vendored
      code, minified and binary files)
- [ ] Queue depth and job failure alerting
- [ ] `promptVersion` stamped on every stored insight
- [ ] Eval golden set (~20 hand-written cases) running before prompt changes ship

---

## 6. Security, privacy, legal

The trust boundary changed. Branchlume used to read metadata; v1 sends **source
code to a third party**. Everything here follows from that.

- [ ] **Privacy policy** — required for a public GitHub App, and it must name
      Google as a sub-processor for code sent to Gemini
- [ ] **Terms of service**
- [ ] **`/security` rewrite** — what leaves the system, to whom, under what data
      terms, and how to turn it off. The page already promises users the truth
      about their data; this is a materially bigger claim than the one it
      currently makes
- [ ] Opt-in by default-off, per repo, plus path exclusions
- [ ] Confirm Gemini paid-tier data terms in writing before launch — don't
      launch on a recollection of what the terms say
- [ ] Token storage: `Account.access_token` — confirm the encryption-at-rest
      claim in `schema.prisma`'s comment is actually true in production
- [ ] Webhook signature verification (exists — `verifyAndDispatchWebhook`)
- [ ] Consider a BYO-API-key option. Not launch-blocking, but it's the answer to
      the first objection any security-conscious team will raise

---

## 7. Pricing — is it needed?

**Short answer: you need metering and quotas at launch. You don't need to charge
money at launch.**

The distinction matters. Unlike the analytics version of this product, v1 has a
**real marginal cost per user** — LLM tokens plus GitHub API calls. Free and
unbounded means strangers' monorepos on your card. But charging on day one, with
no evidence anyone comes back in week two, buys revenue at the cost of the
learning you actually need.

### Recommendation

Launch **free, with hard quotas**, and with the billing plumbing in place but
not yet switched on.

The critical piece is the quota system, not the checkout page. Quotas are
painful to retrofit after users have formed unlimited habits — you end up
taking things away, which is much worse than never having offered them.
`FREE_TIER_REPO_LIMIT = 2` already exists as a blunt version; v1 needs it
per-user, per-repo, and per-day.

### Unit economics — the shape

Work it out with current Gemini rates rather than assumptions, but the structure
is:

```
per repo per month
  ~30 PRs x ~8k tokens of filtered diff   =  ~240k input tokens
  30 daily digests x ~20k tokens context  =  ~600k input tokens
                                          ------------------------
                                             <1M input tokens/repo/month
```

At Flash-tier pricing that is cents per repo per month, and output tokens are
negligible next to input. **Average cost is not the risk — the tail is.** One
monorepo with 500-file PRs can cost more than a hundred normal repos. That's
what the caps are for, and it's why per-repo budgets matter more than
per-account ones.

### Tier sketch (for when you do charge)

| | Free | Pro (~$12–20/mo) | Team (later) |
|---|---|---|---|
| Repos | 2 | 10 | Org-wide |
| Digest | Daily | Daily + on-demand | Daily + on-demand |
| History | 7 days | Full | Full |
| Risk signals | Basic | Full + explanations | Full |
| Email | Yes | Yes | Yes + Slack |

At those margins the business works comfortably. The open question is retention,
not economics — which is exactly why you launch free and instrument it.

**Launch-day pricing checklist:**

- [ ] Quota enforcement live (per user, per repo, per day)
- [ ] Cost attribution per user, so you know who's expensive
- [ ] A "you've hit your limit" state that reads as a product boundary, not a bug
- [ ] Stripe wired but dormant, or a waitlist for a paid tier
- [ ] Decide and *write down* what happens to early free users when pricing lands

---

## 8. Launch mechanics

- [ ] Domain, and a landing page that explains the product in one sentence
- [ ] A demo that works without signup — a public repo's real digest. This
      product is hard to explain and trivial to show
- [ ] Screenshot/GIF of the digest and the agent-attribution number. *"38 of 45
      agent commits merged with no human review"* is the hook
- [ ] Where to launch: Hacker News (Show HN), r/programming, X. The agent-share
      framing is the angle — it's timely and nobody else reports it
- [ ] A feedback path in the app (thumbs up/down doubles as the eval set)
- [ ] Support inbox that reaches you
- [ ] Status expectations — an honest "early, expect rough edges" beats silence

### Week one after launch

- [ ] Watch spend daily
- [ ] Watch sync failures and queue depth daily
- [ ] Read every digest a real user gets for the first week — quality problems
      show up in other people's repos, not yours
- [ ] Ship one visible fix fast; early users forgive bugs, not silence

---

## 9. Launch-day checklist

- [ ] All branches merged; `main` is the product
- [ ] Migrations applied; backup taken and **restore tested**
- [ ] Worker always-on, queue draining
- [ ] Webhooks delivering (check GitHub's delivery log, don't assume)
- [ ] Paid Gemini key; spend cap and kill-switch armed
- [ ] Privacy policy and ToS live and linked
- [ ] `/security` accurate
- [ ] Account deletion works end to end
- [ ] Quotas enforced
- [ ] Error monitoring receiving events; uptime check green
- [ ] Signed out, in a clean browser: sign up → connect → digest, with nobody
      helping

---

## 10. Open decisions

1. **Railway vs Fly vs keeping the Vercel split** — recommendation above is
   Railway, one platform. Needs your call.
2. **Domain** — do you have one?
3. **Charge at launch, or free with quotas?** Recommendation: free with quotas.
4. **Email provider** for digests — needs a sending domain with SPF/DKIM, and
   deliverability warm-up takes days. Start this early; it's the item most
   likely to be discovered late.
5. **BYO-API-key** — in v1, or after the first enterprise-shaped objection?
