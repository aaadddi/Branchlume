/**
 * Standalone entrypoint for the sync worker (backend_spec.md §9 step 6):
 * runs as its own process, separate from the Next.js request/response cycle.
 *
 * Usage: node --env-file=.env scripts/worker.ts
 */
import { assertRequiredEnv } from "../src/lib/env-check.ts";
import { createSyncWorker } from "../src/workers/sync-worker.ts";
import { createResyncScanWorker, scheduleResyncScan } from "../src/workers/resync-scan-worker.ts";
import { createInsightWorker } from "../src/workers/insight-worker.ts";

assertRequiredEnv();

const worker = createSyncWorker();

worker.on("completed", (job) => {
  console.log(`[sync-worker] completed job ${job.id} (repo ${job.data.repoId})`);
});

worker.on("failed", (job, err) => {
  console.error(`[sync-worker] failed job ${job?.id} (repo ${job?.data.repoId}):`, err);
});

console.log("[sync-worker] listening on queue 'repo-sync'");

const scanWorker = createResyncScanWorker();

scanWorker.on("completed", (job) => {
  console.log(`[resync-scan] tick complete:`, job.returnvalue);
});

scanWorker.on("failed", (job, err) => {
  console.error(`[resync-scan] tick failed:`, err);
});

await scheduleResyncScan();
console.log("[resync-scan] listening on queue 'resync-scan', tick scheduled");

// Runs in this same process rather than a third container: it's the same
// dependency graph and idle most of the time, and BullMQ concurrency already
// keeps it from starving the sync workers. Split it out if insight volume
// ever makes the two compete for CPU.
const insightWorker = createInsightWorker();

insightWorker.on("completed", (job) => {
  console.log(`[insight-worker] completed job ${job.id} (repo ${job.data.repoId}) →`, job.returnvalue);
});

insightWorker.on("failed", (job, err) => {
  console.error(`[insight-worker] failed job ${job?.id} (repo ${job?.data.repoId}):`, err);
});

console.log("[insight-worker] listening on queue 'insight'");

// SIGTERM (not just SIGINT) matters here specifically because this runs as
// a container in production — Docker/Kubernetes/systemd send SIGTERM on
// stop/redeploy, not SIGINT (that's a terminal Ctrl+C signal). Without a
// SIGTERM handler, an orchestrated shutdown would hard-kill this process
// after its grace period, potentially mid-job, instead of letting
// `worker.close()` drain in-flight jobs first.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    console.log(`[sync-worker] received ${signal}, draining in-flight jobs before exit`);
    await Promise.all([worker.close(), scanWorker.close(), insightWorker.close()]);
    process.exit(0);
  });
}
