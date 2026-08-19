# Deploying Branchlume

R0 of `ROADMAP.md`: get the app running on the internet, private, no AI.

Two long-running processes, both required:

| Service | Image | Notes |
|---|---|---|
| **web** | `Dockerfile` | Next.js standalone server on `$PORT` |
| **worker** | `Dockerfile.worker` | BullMQ consumer. **Always-on — never scale-to-zero**, a queue consumer that sleeps stops consuming |

Plus managed **Postgres** and **Redis**.

> Everything below is written for Railway (one platform, both services, both
> datastores). Fly.io works the same way with `fly.toml` per service.

---

## 1. Provision

1. New Railway project → add **PostgreSQL** and **Redis** from the template gallery.
2. Add two services from your GitHub repo, both pointed at the same repository:
   - **web** — Dockerfile path `Dockerfile`
   - **worker** — Dockerfile path `Dockerfile.worker`
3. Generate a public domain for **web** only. The worker has no HTTP listener
   and must not be exposed.

### Build memory

`next build` (Turbopack) needs **more than 2 GB** to build this app — it gets
OOM-killed below that, and the failure looks like a bare `SIGKILL`, not an
error message. Railway's default build resources are fine; a self-hosted or
local Docker VM capped at 2 GB is not.

---

## 2. Environment variables

Set on **both** services (the worker shares `src/lib/*` with the app):

```
DATABASE_URL           # Railway: ${{Postgres.DATABASE_URL}}
REDIS_URL              # Railway: ${{Redis.REDIS_URL}}
AUTH_SECRET            # npx auth secret
AUTH_GITHUB_ID
AUTH_GITHUB_SECRET
GITHUB_APP_ID
GITHUB_APP_PRIVATE_KEY
GITHUB_APP_WEBHOOK_SECRET
GITHUB_APP_CLIENT_ID
GITHUB_APP_CLIENT_SECRET
```

`assertRequiredEnv()` (`src/lib/env-check.ts`) refuses to boot without the
first five, so a missing one fails immediately and loudly rather than on some
later request.

### `GITHUB_APP_PRIVATE_KEY` — the one that always breaks first

The `.pem` contents go in as a **single line with literal `\n` sequences**, not
real newlines — `lib/github-app.ts` unescapes them at load. Convert with:

```bash
awk 'BEGIN{ORS="\\n"} {print}' your-app.private-key.pem
```

Paste that output as the value. If sign-in works but private-repo sync fails
with a JWT/PEM parse error, this is why.

---

## 3. Migrations

Set the **web** service's pre-deploy (release) command:

```bash
npm run migrate:deploy
```

This runs `prisma migrate deploy` — applies pending migrations only, never
generates or resets. Set it on **one** service only; two services racing the
same migration is how you get a half-applied schema.

---

## 4. GitHub app configuration

Once the domain exists (`https://<your-domain>`), update both apps.

**OAuth App** (sign-in) → Settings → Developer settings → OAuth Apps:

- Authorization callback URL: `https://<your-domain>/api/auth/callback/github`

**GitHub App** (private repos) → Settings → Developer settings → GitHub Apps:

- Homepage URL: `https://<your-domain>`
- Callback URL: `https://<your-domain>/api/github/installations/callback`
- Setup URL: `https://<your-domain>/api/github/installations/callback`
- Webhook URL: `https://<your-domain>/api/github/webhooks`
- Webhook secret: must equal `GITHUB_APP_WEBHOOK_SECRET`

### Webhook event subscriptions — do not skip

Subscribe to **all** of:

```
Push
Pull request
Pull request review
Check suite
Installation
Installation repositories
```

Permissions: Repository contents (read), Metadata (read), Pull requests (read),
**Checks (read)** — `check_suite` delivers nothing without it.

The handlers for all six already exist in `lib/github-webhooks.ts` and are
listening. Without the subscription they simply never fire, and PR/CI/review
state goes stale silently — no error, no failed sync, just data quietly
drifting out of date. This is the single most likely thing to be wrong after a
successful-looking deploy.

`trustHost: true` is already set in `auth.ts`; without it every OAuth callback
behind Railway's proxy fails with an opaque `UntrustedHost` error.

---

## 5. Verify

```bash
curl https://<your-domain>/api/health
```

Expect `{"status":"ok","db":true,"redis":true}`. A `503` names which
dependency is down.

Then, end to end:

1. Sign in with GitHub in a clean browser.
2. Add a public repo from `/sync`; confirm the worker logs pick up the job.
3. Watch the timeline populate.
4. Push a commit to that repo → confirm GitHub's webhook delivery log shows a
   `200`, and a resync is triggered.
5. Open a PR → confirm the PR appears without a manual resync (this is what
   proves the event subscriptions from §4 actually took effect).

---

## 6. Monitoring

Minimum for R0:

- **Uptime check** on `/api/health` — anything that pages you.
- **Error reporting** — Sentry, or the platform's own log-based alerting. Do
  not build something custom.
- **Worker liveness.** The worker has no HTTP listener, so `/api/health` says
  nothing about it. Until it has its own check, watch for jobs sitting in the
  queue without progressing — that's the symptom of a dead consumer.

---

## Rollback

Redeploy the previous image from the platform's deploy history. Migrations do
**not** roll back automatically: if a release included a destructive migration,
rolling the image back leaves the schema ahead of the code. Prefer additive,
backward-compatible migrations so any image can run against the current schema.
