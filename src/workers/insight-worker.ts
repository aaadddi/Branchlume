import { Worker, UnrecoverableError, type Job } from "bullmq";
import { createRedisConnection } from "../lib/redis.ts";
import { prisma } from "../lib/prisma.ts";
import { INSIGHT_QUEUE, type InsightJobData } from "../lib/queue.ts";
import { generateDigestForWindow, generateBranchDigest, DigestError } from "../lib/digest.ts";
import { generateBranchStory } from "../lib/branch-story.ts";
import { generateCommitExplanation } from "../lib/commit-explain.ts";
import { generateCommitWhy } from "../lib/commit-why.ts";
import { generateBranchCompare } from "../lib/branch-compare.ts";
import { generateArchitecture } from "../lib/architecture.ts";
import { generateBreakRisk } from "../lib/break-risk.ts";
import { InsightError } from "../lib/insights.ts";
import { isLlmConfigured } from "../lib/llm.ts";

async function processInsight(job: Job<InsightJobData>) {
  // No key for ANY provider means AI is switched off for this deployment, not
  // that this job is broken — fail it terminally rather than burning retries
  // against a condition no backoff can change.
  if (!isLlmConfigured()) {
    throw new UnrecoverableError(
      "No LLM API key is set (GEMINI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY) — insight generation is disabled"
    );
  }

  // Stories have no status row to mark, so they short-circuit the digest
  // error handling below entirely — a failed job is visible through the queue,
  // which is also how the UI learns it is still generating.
  // Switched on the discriminant rather than an array membership test: only the
  // former narrows the union, and these variants carry different payloads.
  const { kind } = job.data;
  if (kind === "story" || kind === "compare" || kind === "explain" || kind === "why" || kind === "architecture" || kind === "risk") {
    try {
      if (job.data.kind === "architecture") return await generateArchitecture(job.data.repoId, job.data.userId);
      if (job.data.kind === "risk") return await generateBreakRisk(job.data.repoId, job.data.branch, job.data.userId);
      if (job.data.kind === "story") return await generateBranchStory(job.data.repoId, job.data.branch, job.data.userId);
      if (job.data.kind === "compare") return await generateBranchCompare(job.data.repoId, job.data.branch, job.data.userId);
      if (job.data.kind === "explain") return await generateCommitExplanation(job.data.repoId, job.data.sha, job.data.userId);
      return await generateCommitWhy(job.data.repoId, job.data.sha, job.data.userId);
    } catch (err) {
      if (err instanceof InsightError) throw new UnrecoverableError((err as Error).message);
      throw err;
    }
  }

  try {
    return job.data.kind === "window"
      ? await generateDigestForWindow(
          job.data.repoId,
          new Date(job.data.windowStart),
          new Date(job.data.windowEnd),
          job.data.userId
        )
      : await generateBranchDigest(job.data.repoId, job.data.branch, job.data.userId);
  } catch (err) {
    // Record the failure on the Digest row so the UI can say what went wrong
    // instead of showing a card stuck on "generating" forever. Matched by
    // status=pending rather than an exact window/branch key: generateBranchDigest
    // derives windowEnd from the head commit, which this catch block has no
    // way to know if the failure happened before that was ever computed — the
    // row it created (status still "pending") is still the right one to flag.
    const where =
      job.data.kind === "window"
        ? { repoId: job.data.repoId, branch: "", windowStart: new Date(job.data.windowStart), windowEnd: new Date(job.data.windowEnd) }
        : { repoId: job.data.repoId, branch: job.data.branch, status: "pending" as const };
    await prisma.digest
      .updateMany({ where, data: { status: "failed", error: (err as Error).message.slice(0, 500) } })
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
