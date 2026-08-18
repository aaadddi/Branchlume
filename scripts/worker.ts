/**
 * Standalone entrypoint for the sync worker (backend_spec.md §9 step 6):
 * runs as its own process, separate from the Next.js request/response cycle.
 *
 * Usage: node --env-file=.env scripts/worker.ts
 */
import { createSyncWorker } from "../src/workers/sync-worker.ts";
import { createResyncScanWorker, scheduleResyncScan } from "../src/workers/resync-scan-worker.ts";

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

process.on("SIGINT", async () => {
  await Promise.all([worker.close(), scanWorker.close()]);
  process.exit(0);
});
