import { Worker, UnrecoverableError, type Job } from "bullmq";
import { createRedisConnection } from "../lib/redis.ts";
import { prisma } from "../lib/prisma.ts";
import { INSIGHT_QUEUE, type InsightJobData } from "../lib/queue.ts";
import { generateDigestForWindow, DigestError } from "../lib/digest.ts";
import { isLlmConfigured } from "../lib/llm.ts";

async function processInsight(job: Job<InsightJobData>) {
  const { repoId, windowStart, windowEnd } = job.data;

  // No key means AI is switched off for this deployment, not that this job is
  // broken — fail it terminally rather than burning retries against a
  // condition no backoff can change.
  if (!isLlmConfigured()) {
    throw new UnrecoverableError("GEMINI_API_KEY is not set — insight generation is disabled");
  }

  try {
    return await generateDigestForWindow(repoId, new Date(windowStart), new Date(windowEnd));
  } catch (err) {
    // Record the failure on the Digest row so the dashboard can say what went
    // wrong instead of showing a card stuck on "generating" forever.
    await prisma.digest
      .updateMany({
        where: { repoId, windowStart: new Date(windowStart), windowEnd: new Date(windowEnd) },
        data: { status: "failed", error: (err as Error).message.slice(0, 500) },
      })
      .catch(() => {});

    // A DigestError is a stated precondition failing (AI disabled for the
    // repo, no token, no resolvable commit range). None of those get better
    // by trying again in ten seconds.
    if (err instanceof DigestError) throw new UnrecoverableError((err as Error).message);
    throw err;
  }
}

export function createInsightWorker() {
  return new Worker<InsightJobData>(INSIGHT_QUEUE, processInsight, {
    connection: createRedisConnection(),
    // Lower than repo-sync's 3: these are long, token-expensive calls, and the
    // binding constraint is the provider's rate limit rather than throughput.
    concurrency: 2,
  });
}
