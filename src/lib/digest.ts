// The Overnight Digest (ROADMAP.md R1): turn a window of a repo's history
// into a few plain-English narratives a human can read in under a minute.
//
// Single Gemini call, deliberately. Map-reduce (summarize each PR, then
// summarize the summaries) exists to work around small context windows; a
// night of agent commits fits in Gemini's whole, so the extra machinery would
// buy nothing here and cost a round of fidelity. Revisit in R2 if cost data
// says otherwise.
import { createHash } from "node:crypto";
import { Type, type Schema } from "@google/genai";
import { prisma } from "./prisma.ts";
import { generateJson } from "./llm.ts";
import { fetchRangeDiff, renderDiffForPrompt } from "./diffs.ts";
import { getOctokit } from "./github-sync.ts";
import { resolveSyncToken } from "./user-github.ts";

/**
 * Bump when the prompt or schema changes meaningfully. Part of the Insight
 * unique key, so a bump makes the same window recompute instead of serving a
 * cached answer from a prompt that no longer exists — and keeps outputs from
 * two prompt generations from being silently mixed in the UI.
 */
export const DIGEST_PROMPT_VERSION = 1;

export type Narrative = {
  title: string;
  summary: string;
  commitShas: string[];
  files: string[];
};

export type DigestBody = {
  headline: string;
  narratives: Narrative[];
  /** The long tail — dep bumps, formatting, typo fixes — collapsed to one line instead of padding the list. */
  minorNote: string | null;
};

const RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    headline: {
      type: Type.STRING,
      description: "One sentence for the whole window. What actually changed, in plain terms.",
    },
    narratives: {
      type: Type.ARRAY,
      description: "Themes of work, most significant first. Never one per commit.",
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: "Short label, e.g. 'Auth moved from JWTs to database sessions'." },
          summary: {
            type: Type.STRING,
            description:
              "1-3 sentences on what changed and what it means in practice. Mention consequences a reader could not get from the commit message alone.",
          },
          commitShas: {
            type: Type.ARRAY,
            description: "Full SHAs of every commit in this theme. Required — this is the citation.",
            items: { type: Type.STRING },
          },
          files: {
            type: Type.ARRAY,
            description: "Most relevant file paths touched, at most 5.",
            items: { type: Type.STRING },
          },
        },
        required: ["title", "summary", "commitShas", "files"],
      },
    },
    minorNote: {
      type: Type.STRING,
      description:
        "One line collapsing trivial commits (dependency bumps, formatting, typos), e.g. '+19 commits of dependency bumps and formatting.' Empty string if there were none.",
    },
  },
  required: ["headline", "narratives", "minorNote"],
};

const SYSTEM_INSTRUCTION = `You explain code changes to the engineer who owns the repository but was not watching while the work landed — increasingly, the work was done by an AI agent overnight.

Your job is comprehension, not review. Rules:
- Group commits into a SMALL number of themes (aim for 3-6, fewer if the work is narrow). Never emit one narrative per commit — a list of 45 one-line summaries is exactly what the reader is trying to escape.
- Group by what the change accomplishes: shared file paths, the same subsystem, a single feature arc. Not by author or timestamp.
- Say what the diff shows that the commit message does not: consequences, coupling, things now done differently. Assume commit messages are already accurate and already read.
- Be concrete and specific. "Refactored auth" is useless; "session lookup now hits Postgres on every request, with no cache layer added" is the point.
- Never invent a change you cannot see in the diff. If patches were omitted, reason only from the file list and say so.
- Plain language. No marketing tone, no praise, no filler.
- Put every commit into exactly one narrative, or account for it in minorNote.`;

type CommitRow = {
  sha: string | null;
  messageSummary: string | null;
  authorLogin: string | null;
  timestamp: Date;
  parentShas: string[];
};

function buildPrompt(repoFullName: string, commits: CommitRow[], diffText: string): string {
  const commitList = commits
    .map((c) => `${c.sha} | ${c.timestamp.toISOString()} | ${c.authorLogin ?? "unknown"} | ${c.messageSummary ?? ""}`)
    .join("\n");

  return `Repository: ${repoFullName}
Commits in this window (${commits.length} total), newest first:
sha | timestamp | author | message

${commitList}

Combined diff for this window:

${diffText}`;
}

/** Stable across re-runs: identical inputs must produce an identical hash so the Insight unique key can dedupe them. */
function hashInput(prompt: string): string {
  return createHash("sha256").update(prompt).digest("hex");
}

export class DigestError extends Error {}

/**
 * Generates (or returns the cached) digest for one window.
 *
 * Idempotent by construction: the Insight unique key is
 * (repo, subject, kind, promptVersion) and subjectKey is the input hash, so a
 * BullMQ retry after a crash mid-write re-uses the existing row rather than
 * paying for the call twice.
 */
export async function generateDigestForWindow(
  repoId: string,
  windowStart: Date,
  windowEnd: Date
): Promise<{ digestId: string; status: "ready" | "empty" }> {
  const repo = await prisma.repo.findUniqueOrThrow({ where: { id: repoId } });
  if (!repo.aiEnabled) {
    throw new DigestError(`AI is not enabled for ${repo.owner}/${repo.name}`);
  }

  const digest = await prisma.digest.upsert({
    where: { repoId_windowStart_windowEnd: { repoId, windowStart, windowEnd } },
    create: { repoId, windowStart, windowEnd, status: "pending" },
    update: { status: "pending", error: null },
  });

  const commits = await prisma.event.findMany({
    where: { repoId, type: "commit", timestamp: { gte: windowStart, lt: windowEnd } },
    orderBy: { timestamp: "desc" },
    select: { sha: true, messageSummary: true, authorLogin: true, timestamp: true, parentShas: true },
  });

  if (commits.length === 0) {
    await prisma.digest.update({
      where: { id: digest.id },
      data: { status: "empty", commitCount: 0, insightId: null },
    });
    return { digestId: digest.id, status: "empty" };
  }

  // Oldest commit's first parent → newest commit: the range that produced this
  // window. First parent specifically, so a merge commit's range covers the
  // mainline rather than re-including the whole merged branch.
  const newest = commits[0];
  const oldest = commits[commits.length - 1];
  const baseSha = oldest.parentShas[0];
  const headSha = newest.sha;
  if (!baseSha || !headSha) {
    throw new DigestError("cannot resolve a commit range for this window (missing parent or head sha)");
  }

  const token = await resolveSyncToken(repo);
  if (!token) throw new DigestError(`no usable GitHub token for ${repo.owner}/${repo.name}`);

  const diff = await fetchRangeDiff(getOctokit(token), repo.owner, repo.name, baseSha, headSha);
  const prompt = buildPrompt(`${repo.owner}/${repo.name}`, commits, renderDiffForPrompt(diff));
  const inputHash = hashInput(prompt);

  const existing = await prisma.insight.findUnique({
    where: {
      repoId_subjectType_subjectKey_kind_promptVersion: {
        repoId,
        subjectType: "window",
        subjectKey: inputHash,
        kind: "digest",
        promptVersion: DIGEST_PROMPT_VERSION,
      },
    },
  });

  let insightId: string;
  if (existing) {
    insightId = existing.id;
  } else {
    const result = await generateJson<DigestBody>({
      prompt,
      schema: RESPONSE_SCHEMA,
      systemInstruction: SYSTEM_INSTRUCTION,
    });
    const created = await prisma.insight.create({
      data: {
        repoId,
        subjectType: "window",
        subjectKey: inputHash,
        kind: "digest",
        promptVersion: DIGEST_PROMPT_VERSION,
        model: result.model,
        inputHash,
        body: result.data as object,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
      },
    });
    insightId = created.id;
    console.log(
      `[digest] ${repo.owner}/${repo.name} ${windowStart.toISOString()}..${windowEnd.toISOString()} — ` +
        `${commits.length} commits, ${result.tokensIn} in / ${result.tokensOut} out (${result.model})`
    );
  }

  await prisma.digest.update({
    where: { id: digest.id },
    data: { status: "ready", insightId, commitCount: commits.length, error: null },
  });

  return { digestId: digest.id, status: "ready" };
}
