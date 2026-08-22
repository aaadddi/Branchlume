// Webhook dispatch — deliberately split out of lib/github-app.ts, which is
// a dependency of resolveSyncToken and therefore reachable from the
// standalone worker script (plain `node`, no path-alias resolution). This
// file needs lib/repos.ts (Next-only, @/ aliases), so keeping it separate
// means the worker's import graph never has to load it.
import { prisma } from "@/lib/prisma";
import { triggerManualSync } from "@/lib/repos";
import { enqueuePullRequestOnlySync } from "@/lib/queue";
import {
  getGithubApp,
  upsertInstallationRecord,
  markInstallationGone,
  releaseRepo,
  attachInstallationRepos,
  attachRepo,
} from "@/lib/github-app";

// Registered once per process — Node caches the module, so importing this
// file (which the webhook route does, to call verifyAndDispatchWebhook) is
// enough to wire these up exactly once.
const githubApp = getGithubApp();

githubApp.webhooks.on("push", async ({ payload }) => {
  const owner = payload.repository.owner?.login;
  if (!owner) return;
  const repo = await prisma.repo.findUnique({
    where: { owner_name: { owner, name: payload.repository.name } },
  });
  if (!repo?.installationId) return;
  // Reuses the same 60s cooldown every manual-sync UI path already goes
  // through — a burst of pushes debounces for free, no new logic needed.
  await triggerManualSync(repo.id);
});

// PR/review/CI state (PullRequest.reviewDecision, checkStatus) only changes
// on these — a push alone won't catch someone approving a review or CI
// finishing with no new commits. Runs the lightweight pr-only refresh
// (fetchPullRequests + upsertPullRequests, no commit-history walk) rather
// than a full resync — a review approval doesn't change commit history, so
// re-walking it on every one of these would be needless GitHub API load.
// The resync-scan poller (lib/resync-schedule.ts) is still the safety net
// for anything this misses, including catching up commit history itself if
// a push delivery was ever missed. Scoped to `check_suite.completed`
// specifically — `requested`/`in_progress` fire far more often and carry no
// new state worth a refresh.
githubApp.webhooks.on(
  ["pull_request", "pull_request_review", "check_suite.completed"],
  async ({ name, payload }) => {
    const owner = payload.repository.owner?.login;
    if (!owner) return;
    const repo = await prisma.repo.findUnique({
      where: { owner_name: { owner, name: payload.repository.name } },
    });
    // Same "we don't sync this anymore" gate triggerManualSync applies for push.
    if (!repo?.installationId || repo.archivedAt) return;

    // A merge is the one event in this group that changes commit history and
    // branch state rather than just PR metadata: it puts a merge commit on the
    // base branch and gives the head branch its mergedAt. The pr-only path
    // writes neither — it never calls upsertBranches — so a merged PR would
    // flip to "merged" in the PullRequest table while Branch.mergedAt, which
    // is what the timeline actually orders and renders on, stayed null until
    // the next full sync up to an hour later.
    //
    // The push handler above would otherwise cover this, but only for an App
    // actually subscribed to `push` — a subscription this code can't verify
    // and doesn't control. Routing a merge to the full sync directly means
    // the timeline is correct either way.
    if (name === "pull_request" && payload.action === "closed" && payload.pull_request.merged) {
      await triggerManualSync(repo.id);
      return;
    }
    await enqueuePullRequestOnlySync(repo.id);
  }
);

githubApp.webhooks.on("installation.created", async ({ payload }) => {
  await upsertInstallationRecord(payload.installation);
});

githubApp.webhooks.on(["installation.deleted", "installation.suspend"], async ({ payload }) => {
  await markInstallationGone(String(payload.installation.id));
});

githubApp.webhooks.on("installation.unsuspend", async ({ payload }) => {
  const installationId = String(payload.installation.id);
  await prisma.githubAppInstallation
    .update({ where: { installationId }, data: { suspendedAt: null } })
    .catch(() => {});
  // Suspending ran markInstallationGone, which nulled installationId on every
  // repo the installation covered — clearing suspendedAt alone would bring the
  // account out of suspension with a healthy-looking registry row and every
  // webhook still being silently dropped.
  await attachInstallationRepos(installationId);
});

githubApp.webhooks.on("installation_repositories.added", async ({ payload }) => {
  const installationId = String(payload.installation.id);
  for (const repo of payload.repositories_added) {
    const [owner, name] = repo.full_name.split("/");
    await attachRepo(owner, name, installationId);
  }
});

githubApp.webhooks.on("installation_repositories.removed", async ({ payload }) => {
  for (const repo of payload.repositories_removed) {
    const [owner, name] = repo.full_name.split("/");
    await releaseRepo(owner, name);
  }
});

/** Verifies the signature (throws if invalid) and dispatches to the handlers registered above. Callers must read the raw body via request.text() — never request.json() first, verification needs the exact original bytes. */
export async function verifyAndDispatchWebhook(request: Request): Promise<void> {
  const id = request.headers.get("x-github-delivery") ?? "";
  const name = request.headers.get("x-github-event") ?? "";
  const signature = request.headers.get("x-hub-signature-256") ?? "";
  const payload = await request.text();
  await githubApp.webhooks.verifyAndReceive({ id, name: name as never, payload, signature });
}
