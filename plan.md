# Branchlume: Book + Tracker

## Vision

Branchlume today is one thing: a branch timeline (the "Book" — an organized,
browsable record of what happened). It's missing the "Tracker" — a live pulse
of what needs a human right now (stale PRs, failing CI, unreviewed work).
The Tracker is the bigger opportunity: it's what makes someone open the app
daily instead of once.

## Data audit

What `github-sync.ts` already pulls, vs. what's sitting unused in GitHub's API:

| Already captured | Notable gaps |
|---|---|
| Default-branch commit history (sha, message headline, author, timestamp, parents) | No diff stats — additions/deletions/files-changed per commit |
| **Merged** PRs only (title, author, head/base branch, merge time, commit count) | No open/draft PRs, no labels, no review state, no PR body, no comment count |
| Branch refs (current HEAD per branch) | No per-branch commit history beyond the merged-PR approximation |
| Release tags | — |
| — | No CI/check-run status |
| — | No issues |

## Phases

### Phase 1 — Pull request state (this pass)

The single highest-leverage addition: a `PullRequest` table that tracks open
PRs (not just merged ones), their review decision, and CI status. This alone
unlocks a real "Needs attention" feed.

- New Prisma model `PullRequest` (mutable snapshot, not an `Event` — PRs
  change state, `Event` rows are immutable facts).
- New GraphQL query in `github-sync.ts`: `fetchPullRequests` — all states
  (open/closed/merged), with `reviewDecision`, `statusCheckRollup`, labels,
  comment count, additions/deletions.
- New `upsertPullRequests` (mirrors `upsertBranches`'s upsert-by-natural-key
  style) in `lib/pull-requests.ts`.
- Wire into `sync-worker.ts` alongside the existing merged-PR/refs/tags fetch.
- Dashboard: replace the "Needs attention" section's days-since-commit
  heuristic with real signal — PRs waiting on review, changes requested,
  failing CI, open >N days.
- New "Open pull requests" section on the dashboard.

### Phase 2 — Branch/PR cross-reference in the graph

- Badge each branch lane in the timeline with its PR's live state (CI
  pass/fail, review decision) instead of just merged/unmerged.
- Commit diff stats (additions/deletions/files) → weight the graph by real
  change size, not just commit count.

### Phase 1.5 — Data freshness (how PR/CI/review state actually stays current)

Right now the GitHub App is only subscribed to `Push, Installation,
Installation repositories` webhook events. `PullRequest` rows (state, review
decision, CI status) only refresh when a *push*-triggered full sync happens —
someone approving a review or CI finishing with no new commits produces zero
signal, so that data can silently go stale for as long as a PR sits without a
new commit.

- [ ] Add `pull_request`, `pull_request_review`, and `check_suite` to the
      GitHub App's webhook event subscriptions (manual change in the GitHub
      App settings, same place `Push` was configured).
- [ ] Add handlers for those events in `lib/github-webhooks.ts`.
- [ ] Add a lightweight "PR-only" refresh path (`fetchPullRequests` +
      `upsertPullRequests` alone, skipping the full commit-history walk) —
      a full resync is overkill for a review approval or a CI completion.
- [ ] Polling safety net: a BullMQ repeatable job (every few hours) running
      the same PR-only refresh across all installed repos, to cover missed
      webhook deliveries.

### Phase 3 — The Book

- Changelog view: group merged PRs/commits between release tags.
- Contributor profile pages (the `Author`/`Aggregate` tables already exist,
  just underused).
- File/path history — **scoped out of this pass.** The codebase already has
  a precedent for this shape of feature (`api/repos/[id]/branch-commits`
  lazy-fetches from GitHub's compare API + caches in Redis indefinitely,
  since per-commit file data was never eagerly synced). The same pattern
  would work for "commits touching a path" via GitHub's REST
  `GET /commits?path=`, but with no file tree synced anywhere, the only
  entry point would be a bare text input with no way to discover valid
  paths — a weak, half-featured UX on its own. Doing this properly needs a
  browsable/searchable file tree first (its own scoping decision), so it's
  deferred rather than half-built.

### Phase 4 — Optional: issues

Only if Branchlume wants to move into project-tracking territory, not just
Git. Lower priority than 1–3. Kept as its own repo-level tab rather than
folded into the cross-repo Tracker dashboard, to respect that framing —
issue-tracking is a different domain than "what needs attention in my Git
history."

## Status

- [x] Phase 1 — `PullRequest` model + migration, `fetchPullRequests` (GraphQL:
      state/isDraft/reviewDecision/statusCheckRollup/labels/diff stats),
      `upsertPullRequests`, wired into `sync-worker.ts`. Dashboard's "Needs
      attention" now runs on real PR signal (failing checks > changes
      requested > stale) instead of days-since-commit; added an "Open pull
      requests" section. **Not yet verified against live GitHub data** — the
      one synced repo (`aaadddi/Branchlume`) is private with no
      `installationId`: it was never connected through the GitHub App's
      private-repo flow, and the sign-in OAuth token intentionally has no
      repo scope. Needs Settings → "Connect private repos" before a resync
      can populate real PR data. (Not a `.env`/token problem — see
      `resolveSyncToken` in `lib/user-github.ts`.)
- [x] Phase 2 — `repos/[id]/page.tsx` now joins `Branch` → `PullRequest` by
      head ref name; `BranchSpineDTO` carries `prNumber`/`checkStatus`/
      `reviewDecision`/`additions`/`deletions`/`changedFiles`. Timeline
      lanes get a small CI-status dot (verified via synthetic-data preview:
      green/red dots render correctly, absent when no PR data). Branch
      detail panel shows PR number, check/review badges, and diff stats.
      Extracted `CheckBadge`/`ReviewBadge` into `components/pr-badges.tsx`,
      shared between the dashboard and the branch panel.
- [ ] Phase 1.5 — Data freshness (webhooks + polling), see above. Not
      started — needs a decision on cadence plus a GitHub App settings
      change I can't make myself.
- [x] Phase 3 (partial) — Changelog + Contributors shipped; File/path
      history deferred (see above).
  - New `RepoShell` (`components/repo-shell.tsx`), extracted from the old
    per-page `Shell`, adds a Timeline/Changelog/Contributors tab nav —
    now shared across all three repo sub-pages.
  - `repos/[id]/changelog/page.tsx` — merged PRs (from `Event` +
    `PullRequest` for diff-stat enrichment) bucketed into release-tag
    windows via a new pure `groupByRelease` (`lib/changelog.ts`),
    unit-verified against a synthetic tag/entry set (correct bucketing,
    total-count preservation, no-tags and empty-entries edge cases).
  - `repos/[id]/contributors/page.tsx` (ranked list, commit counts via
    `Event.groupBy`) and `.../contributors/[login]/page.tsx` (profile:
    stats, 90-day sparkline, recent commits).
  - Consolidated duplicate `Sparkline`/`daysAgo` implementations that had
    crept into `dashboard/page.tsx` into the already-existing shared
    `components/sparkline.tsx` / new `lib/format.ts` helper.
  - **Verified against real (not just synthetic) data** — server logs show
    `/changelog`, `/contributors`, and `/contributors/aaadddi` all
    returning 200 from an authenticated session.
- [x] Phase 4 — New `Issue` model (mutable snapshot, same shape as
      `PullRequest`), `fetchIssues`/`upsertIssues` wired into
      `sync-worker.ts`, and a new `repos/[id]/issues` tab (open/closed
      toggle, labels, comment counts). Kept as its own repo-level tab, not
      folded into the cross-repo Tracker dashboard, per the "optional,
      lower priority" framing. Migration applied; new queries verified
      directly against the real DB; route compiles and 404s correctly
      (auth-gated) with no crash.


1. Build proper worker service