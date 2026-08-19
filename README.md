# Branchlume

Git Timeline App — backend. Lets a user browse a GitHub repo's commit/branch/merge
history as a zoomable timeline. This repo is the backend half (Next.js API routes +
Postgres + Redis + a BullMQ sync worker); the frontend (D3 timeline UI) hasn't been
built yet. See `../backend_spec.md` and `../frontend_spec.md` for the full design.

## Architecture

```
GitHub  --(GraphQL/REST)-->  sync worker (BullMQ)  -->  Postgres
                                                          |
                                    Next.js API routes ---+---> Redis (job queue + commit cache)
                                            |
                                       (frontend, not built yet)
```

- **Next.js (App Router)** — API routes under `src/app/api/`, plus a `/` smoke-test
  page for the auth flow.
- **Postgres** — `repos`, `events` (append-only, normalized commit/merge/PR/branch
  events), `authors`, `aggregates` (day/week/month rollups, one table keyed by a
  `granularity` column), plus Auth.js's session tables. Schema: `prisma/schema.prisma`.
- **Redis** — backs the BullMQ job queue and caches immutable commit detail lookups.
- **Sync worker** (`scripts/worker.ts` / `src/workers/sync-worker.ts`) — a standalone
  process, separate from the request/response cycle. Handles initial full-history
  sync (resumable via a stored GraphQL cursor, page-capped per run, self-re-enqueues
  the remainder) and incremental sync (via GraphQL `since`). Rolls up aggregates once
  per completed sync, scoped to the affected date range only.
- **Auth** — NextAuth v5 (Auth.js) with a GitHub OAuth App, database-backed sessions.
  Public repos don't require sign-in to add/sync (GitHub allows unauthenticated/app-level
  reads); the OAuth token is only used for the `/api/debug/whoami` smoke test today.
  A separate GitHub App (for private repo access) is scaffolded in `.env` but not wired
  up yet.

## Prerequisites

- Node.js 23+ (uses native TypeScript execution for the worker/scripts — no `ts-node`)
- [Podman](https://podman.io/) (or Docker, if you'd rather adapt `docker-compose.yml`)

## Setup

1. **Start Postgres + Redis.** This project uses plain `podman run` rather than
   `podman-compose`/`docker-compose` (neither was available in the dev environment):

   ```bash
   podman machine start   # if not already running

   podman run -d --name branchlume-postgres \
     -e POSTGRES_USER=branchlume \
     -e POSTGRES_PASSWORD=branchlume \
     -e POSTGRES_DB=branchlume \
     -p 5432:5432 \
     -v branchlume-pgdata:/var/lib/postgresql/data \
     postgres:16

   podman run -d --name branchlume-redis \
     -p 6379:6379 \
     -v branchlume-redisdata:/data \
     redis:7
   ```

   (`docker-compose.yml` in the repo root documents the equivalent config if you
   switch to a compose-based workflow later.)

2. **Install dependencies**: `npm install`

3. **Configure `.env`**: `cp .env.sample .env`, then fill in the values:
   - `DATABASE_URL`, `REDIS_URL` — match the containers above by default
   - `AUTH_SECRET`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET` — from a GitHub OAuth App
     (github.com → Settings → Developer settings → OAuth Apps). Callback URL:
     `http://localhost:3000/api/auth/callback/github`
   - `GITHUB_APP_*` — powers the private-repo/org installation flow (Settings → "Connect
     private repos"). See `.env.sample` for the exact GitHub App settings to use when
     creating it. Optional for local dev if you only care about public repos.

   No shared/app-level sync token exists — every sync (public or private repo) goes
   through a real account's own GitHub access: an installation token if the repo was
   added via the GitHub App, otherwise the signed-in user's own OAuth token (or, for
   the automatic resync scanner, borrowed from any other account that has access to
   the same repo and a token on file). A repo with nobody's usable token fails fast
   instead of guessing with a credential that isn't actually anyone's.

4. **Run migrations**: `npx prisma migrate deploy`

## Running

Two processes, in separate terminals:

```bash
npm run dev      # Next.js dev server, http://localhost:3000
npm run worker   # sync worker — must be running for repo syncs to actually happen
```

## API surface

Adding a repo, triggering a sync, and reading repo/branch metadata all happen through
server actions and direct Prisma reads in the page components now, not a REST layer —
an earlier version of this app had matching `/api/repos*` routes for those, but nothing
called them once the pages did their own server-side reads, so they were removed rather
than left as unused, untested surface. What's left under `/api` is only what the
timeline UI actually fetches client-side, plus auth:

```
GET    /api/repos/:id/timeline          aggregate or per-commit data — see below
GET    /api/repos/:id/main-commits      paginated, searchable default-branch history (reads Postgres only)
GET    /api/repos/:id/branch-commits    a branch's commit list, fetched from GitHub on first click, cached forever after
GET    /api/repos/:id/commits/:sha      single commit detail, lazy-fetched + cached
GET    /api/repos/:id/status            sync status, polled by the dashboard while a newly added repo is syncing
GET    /api/me/repos                    the signed-in user's GitHub repos (public + any installed private/org repos), fetched on demand when the dashboard's sync picker opens
GET    /api/auth/*                      NextAuth routes
GET    /api/github/installations/callback   GitHub App install/OAuth redirect target — see Settings → "Connect private repos"
POST   /api/github/webhooks             GitHub App webhook receiver (push, pull_request, pull_request_review, check_suite, installation, installation_repositories)
```

`/timeline` takes `granularity` (`month|week|day|commit`) and optional `from`/`to`
(ISO8601). The server enforces the granularity/range-width contract itself — if the
requested granularity doesn't match what the range width allows, it's coerced and
the response carries `X-Granularity` / `X-Granularity-Coerced` headers reporting what
was actually served. `commit` granularity requires `from`/`to`.

`/branches` is fetched once in full by the client and filtered locally as the zoom
range changes — see the frontend notes below.

## What's built vs. pending

Done: GitHub OAuth login, Postgres schema, GraphQL ingestion + normalization,
resumable BullMQ sync worker (verified against real repos — including a ~4,200-commit
one requiring several resumed job runs), the timeline + branches + commit-detail read
API, and the frontend timeline view: a continuous main-line git graph with drag-to-zoom
and preset ranges, branch lanes that reveal progressively as you zoom in, commit dots
only at the finest zoom tier, release-tag markers on the main line, a lazy commit-detail
panel, and a light/dark theme toggle.

Branch spines are materialized from merged-PR data at sync time (`branches` table:
name, base/head SHA, created/merged timestamps, commit count, unique authors,
`significance_score`, a stable per-name `color`). Branches that are opened but never
merged aren't materialized — there's no meaningful diverge-and-rejoin shape to draw
for those, so they stay as raw `branch_created` events only.

`significance_score` replaces a boolean "is this a major branch" flag with a weighted,
normalized ranking (commit count, lifespan, unique authors, merge recency — each capped
to 0..1 before weighting so no single signal dominates). The default timeline view takes
the top 8 branches by score; zoomed in, visibility switches to a pixel-width threshold
with hysteresis (show above 10px, hide below 6px, distinct thresholds to avoid flicker
right at the boundary) computed entirely client-side against the branch list fetched
once — capped at 15 visible branches with a "+N more" indicator for the rest. Branch
curves also get a fixed minimum on-screen arc width regardless of true duration, so a
branch that lived for a day doesn't render as an unreadable spike next to a branch that
lived for months — only the diverge/merge touch points shift slightly (symmetrically,
around the branch's true time-center) to make room; commit dots and release tags always
use exact timestamps.

Also done: the GitHub App integration — installation flow (personal + org accounts),
private-repo sync via installation tokens, and a webhook receiver that auto-triggers
a debounced resync on push, PR open/update, PR review, and CI (`check_suite`)
completion, and keeps installation state in sync on install/uninstall/suspend/repo
removal. The periodic resync-scan worker is the polling safety net for any webhook
delivery this misses, or for repos with no GitHub App installation at all.

Pending: Redis caching for `/timeline` itself (commit detail is already cached), CDN
edge caching for public aggregate reads, cache warming for popular repos, and author
filtering / color-by-author.

## Notes / known trade-offs

- Prisma is generated with the classic `prisma-client-js` provider rather than the
  newer `prisma-client` generator — the newer one emits extensionless internal
  imports that Node's native TS execution can't resolve, which broke the standalone
  worker script. This does produce two non-fatal Turbopack build warnings about
  dynamic engine-path resolution; revisit with Prisma's driver adapters if that
  becomes a real problem at deploy time.
- `src/lib/*` and `src/workers/*` that the worker script depends on use relative
  imports with explicit `.ts` extensions (`allowImportingTsExtensions` in
  `tsconfig.json`) rather than the `@/` alias, so the same files work both under
  Next.js's bundler and under plain `node` running the worker standalone. API route
  files themselves still use `@/` freely.
