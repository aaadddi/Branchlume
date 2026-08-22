// The Overnight Digest (ROADMAP.md R1): turn a window of a repo's history
// into a few plain-English narratives a human can read in under a minute.
//
// A SINGLE model call, deliberately. Map-reduce (summarize each PR, then
// summarize the summaries) exists to work around small context windows; a
// night of agent commits fits in a modern context window whole, so the extra
// machinery would buy nothing here and cost a round of fidelity. Revisit in R2
// if cost data says otherwise.
//
// Which provider actually runs it is lib/llm.ts's business, not this file's —
// the prompt and its schema are provider-neutral (JsonSchema, not any one
// SDK's type) so the same digest can be produced on the app's key or a user's
// own Gemini/OpenAI/Anthropic key.
import { createHash } from "node:crypto";
import { prisma } from "./prisma.ts";
import { generateJson, LlmAuthError, type JsonSchema } from "./llm.ts";
import { resolveLlmCredentials, markLlmKeyFailed } from "./llm-credentials.ts";
import { checkAllowance, recordUsage } from "./entitlements.ts";
import { fetchRangeDiff, renderDiffForPrompt } from "./diffs.ts";
import { detectRiskSignals, type RiskFlag } from "./risk-signals.ts";
import { getOctokit } from "./github-sync.ts";
import { resolveSyncToken } from "./user-github.ts";

/**
 * Bump when the prompt or schema changes meaningfully. Part of the Insight
 * unique key, so a bump makes the same window recompute instead of serving a
 * cached answer from a prompt that no longer exists — and keeps outputs from
 * two prompt generations from being silently mixed in the UI.
 */
export const DIGEST_PROMPT_VERSION = 3;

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

export type { RiskFlag };

const RESPONSE_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    headline: {
      type: "string",
      description:
        "ONE short sentence (max ~20 words) for the whole window. Plain terms. Do not list every area touched — name the most significant change.",
    },
    narratives: {
      type: "array",
      description: "Themes of work, most significant first. Never one per commit.",
      items: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description:
              "Short scannable label, MAX 8 WORDS, no trailing period. It is read in a collapsed list, so it must stand alone, e.g. 'Auth moved from JWTs to DB sessions'.",
          },
          summary: {
            type: "string",
            description:
              "AT MOST 2 sentences. What changed and the one consequence that matters. Only shown when the reader expands the topic, so lead with the part they could not get from the commit message. No lists, no restating the title.",
          },
          commitShas: {
            type: "array",
            description: "Full SHAs of every commit in this theme. Required — this is the citation.",
            items: { type: "string" },
          },
          files: {
            type: "array",
            description: "Most relevant file paths touched, at most 5.",
            items: { type: "string" },
          },
        },
        required: ["title", "summary", "commitShas", "files"],
      },
    },
    minorNote: {
      type: "string",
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
- Be BRIEF. Titles are scanned in a collapsed list; summaries are at most two sentences. Density over completeness — a reader who wants everything can read the diff. Do not enumerate every file or feature touched.
- Never invent a change you cannot see in the diff. If patches were omitted, reason only from the file list and say so.
- Plain language. No marketing tone, no praise, no filler.
- Put every commit into exactly one narrative, or account for it in minorNote.
- Some entries are "Merge pull request #N from owner/branch-name" commits — these mark a PR boundary and carry no code of their own. If a narrative corresponds to a specific PR, include that merge commit's own sha in commitShas alongside the real commits, so the PR (and its source branch) stays identifiable. Never invent a PR or branch name that is not literally present in a commit line.`;

/** Minimal shape buildPrompt needs — Event rows and RangeDiff.commits both normalize to this. */
type PromptCommit = {
  sha: string | null;
  messageSummary: string | null;
  authorLogin: string | null;
  timestamp: Date;
};

function buildPrompt(repoFullName: string, commits: PromptCommit[], diffText: string): string {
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

/**
 * Shared by both digest paths (time-windowed and per-branch): risk-flag the
 * diff, build the prompt, reuse a cached Insight or pay for a fresh one, and
 * write the result onto an already-created Digest row. The two callers differ
 * only in how they arrive at a commit list, a base/head range, and a Digest
 * row identity — everything after that is identical.
 */
async function runDigestPipeline(params: {
  repo: { id: string; owner: string; name: string; installationId: string | null };
  digestId: string;
  /** Who asked, and therefore whose key pays and whose quota is charged. Null for scheduled work. */
  userId: string | null;
  /** Everything shown to the model — commits AND merges, so a merge's "from owner/branch" text is visible for citation. */
  promptCommits: PromptCommit[];
  /** What the UI calls "N commits" — real commits only, so a merge-structural row never inflates the displayed count. */
  commitCount: number;
  baseSha: string;
  headSha: string;
  windowStart: Date;
  windowEnd: Date;
}): Promise<{ digestId: string; status: "ready"; riskFlags: RiskFlag[] }> {
  const { repo, digestId, userId, promptCommits, commitCount, baseSha, headSha, windowStart, windowEnd } = params;

  const token = await resolveSyncToken(repo);
  if (!token) throw new DigestError(`no usable GitHub token for ${repo.owner}/${repo.name}`);

  const diff = await fetchRangeDiff(getOctokit(token), repo.owner, repo.name, baseSha, headSha);
  // Deterministic, computed on the diff already in memory — no extra GitHub
  // call, no LLM call, so this runs unconditionally rather than being its own
  // opt-in or its own cache entry.
  const riskFlags = detectRiskSignals(diff);
  const prompt = buildPrompt(`${repo.owner}/${repo.name}`, promptCommits, renderDiffForPrompt(diff));
  const inputHash = hashInput(prompt);

  const existing = await prisma.insight.findUnique({
    where: {
      repoId_subjectType_subjectKey_kind_promptVersion: {
        repoId: repo.id,
        subjectType: "window",
        subjectKey: inputHash,
        kind: "digest",
        promptVersion: DIGEST_PROMPT_VERSION,
      },
    },
  });

  let insightId: string;
  if (existing) {
    // A cache hit reached no provider, so it charges no quota and bills no key.
    // This is why a re-opened dashboard and a BullMQ retry are both free.
    insightId = existing.id;
  } else {
    // The authoritative allowance check: the enqueue path checked too, so the
    // UI could refuse instantly, but a bound server action is directly callable
    // and only this one runs immediately before money is spent.
    if (userId) {
      const allowance = await checkAllowance(userId, "digest");
      if (!allowance.allowed) {
        throw new DigestError(
          allowance.reason === "plan"
            ? "Digests are not included on your plan"
            : `Monthly digest limit reached (${allowance.used}/${allowance.limit})`
        );
      }
    }

    const credentials = await resolveLlmCredentials(userId);
    if (!credentials) throw new DigestError("no LLM provider is configured");

    let result;
    try {
      result = await generateJson<DigestBody>({
        prompt,
        schema: RESPONSE_SCHEMA,
        systemInstruction: SYSTEM_INSTRUCTION,
        credentials,
      });
    } catch (err) {
      // Their key, their problem to fix — but only if it was theirs. Flagging
      // the row stops every later job silently falling back onto our bill
      // without the user ever being told the key went bad.
      if (err instanceof LlmAuthError && credentials.userId) {
        await markLlmKeyFailed(credentials.userId, (err as Error).message);
      }
      throw err;
    }

    if (userId) {
      await recordUsage({
        userId,
        kind: "digest",
        ownKey: Boolean(credentials.userId),
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
      });
    }
    const created = await prisma.insight.create({
      data: {
        repoId: repo.id,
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
        `${commitCount} commits, ${result.tokensIn} in / ${result.tokensOut} out (${result.provider}/${result.model})`
    );
  }

  await prisma.digest.update({
    where: { id: digestId },
    data: { status: "ready", insightId, commitCount, error: null, riskFlags: riskFlags as object, headSha },
  });

  return { digestId, status: "ready", riskFlags };
}

/**
 * How far back a digest looks. "24h" is the overnight-agent-run case the
 * product is built around; the longer windows are for coming back after time
 * off, when a day's worth of catching up isn't enough.
 */
export const DIGEST_PERIODS = ["24h", "7d", "30d"] as const;
export type DigestPeriod = (typeof DIGEST_PERIODS)[number];

export const DIGEST_PERIOD_LABELS: Record<DigestPeriod, string> = {
  "24h": "24 hours",
  "7d": "7 days",
  "30d": "30 days",
};

const PERIOD_HOURS: Record<DigestPeriod, number> = { "24h": 24, "7d": 24 * 7, "30d": 24 * 30 };

export function isDigestPeriod(v: string | undefined): v is DigestPeriod {
  return (DIGEST_PERIODS as readonly string[]).includes(v ?? "");
}

/**
 * Snapped to the hour so a window is stable across a session — which is what
 * lets the queue's jobId dedupe repeat asks for "today's digest" instead of
 * billing a fresh call each time the page is opened.
 *
 * Lives here rather than in digest-queries.ts because that module uses `@/`
 * aliases and is therefore Next-only — the worker (plain `node`) has to be
 * able to compute the same window.
 */
export function digestWindow(period: DigestPeriod = "24h", now = new Date()): { windowStart: Date; windowEnd: Date } {
  const windowEnd = new Date(now);
  windowEnd.setMinutes(0, 0, 0);
  const windowStart = new Date(windowEnd.getTime() - PERIOD_HOURS[period] * 60 * 60 * 1000);
  return { windowStart, windowEnd };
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
  windowEnd: Date,
  userId: string | null = null
): Promise<{ digestId: string; status: "ready" | "empty"; riskFlags: RiskFlag[] }> {
  const repo = await prisma.repo.findUniqueOrThrow({ where: { id: repoId } });
  if (!repo.aiEnabled) {
    throw new DigestError(`AI is not enabled for ${repo.owner}/${repo.name}`);
  }

  const digest = await prisma.digest.upsert({
    where: { repoId_branch_windowStart_windowEnd: { repoId, branch: "", windowStart, windowEnd } },
    create: { repoId, branch: "", windowStart, windowEnd, status: "pending" },
    update: { status: "pending", error: null },
  });

  // Includes "merge" events (GitHub's "Merge pull request #N from
  // owner/branch" commits), not just "commit" — those are the only place a
  // PR's source branch name exists anywhere in the synced data, and without
  // them in the prompt there is nothing for a narrative to cite that could
  // ever reveal which branch it came from (verified: branch attribution was
  // a structural no-op before this — the query excluded every merge commit
  // outright). commitCount below still counts only real commits, so a
  // window's displayed count doesn't inflate with git-structural artifacts.
  const allEvents = await prisma.event.findMany({
    where: { repoId, type: { in: ["commit", "merge"] }, timestamp: { gte: windowStart, lt: windowEnd } },
    orderBy: { timestamp: "desc" },
    select: { sha: true, messageSummary: true, authorLogin: true, timestamp: true, parentShas: true, type: true },
  });
  const commits = allEvents.filter((e) => e.type === "commit");

  if (allEvents.length === 0) {
    await prisma.digest.update({
      where: { id: digest.id },
      data: { status: "empty", commitCount: 0, insightId: null, riskFlags: [] },
    });
    return { digestId: digest.id, status: "empty", riskFlags: [] };
  }

  // Oldest event's first parent → newest event: the range that produced this
  // window. First parent specifically, so a merge commit's range covers the
  // mainline rather than re-including the whole merged branch. Uses
  // allEvents (not the commits-only filter above) since a merge can
  // legitimately be the newest or oldest thing in the window.
  const newest = allEvents[0];
  const oldest = allEvents[allEvents.length - 1];
  const baseSha = oldest.parentShas[0];
  const headSha = newest.sha;
  if (!baseSha || !headSha) {
    throw new DigestError("cannot resolve a commit range for this window (missing parent or head sha)");
  }

  return runDigestPipeline({
    repo,
    digestId: digest.id,
    userId,
    promptCommits: allEvents,
    commitCount: commits.length,
    baseSha,
    headSha,
    windowStart,
    windowEnd,
  });
}

/**
 * A single branch's whole base->head diff — "what did this feature branch
 * actually do," independent of any time period. A feature branch is a
 * bounded unit of work, not a recency question, so unlike the window digest
 * above this never looks at Event rows (which only ever cover the default
 * branch anyway — see README) and instead reads the materialized Branch
 * row's own baseSha/headSha directly.
 *
 * windowEnd is the head commit's own timestamp, not "now" — that's what
 * keeps the Digest row's identity (and therefore its cache) stable for as
 * long as the branch hasn't moved. A new commit changes headSha, which
 * changes this timestamp, which is exactly when a re-generate *should* miss
 * the cache.
 */
export async function generateBranchDigest(
  repoId: string,
  branchName: string,
  userId: string | null = null
): Promise<{ digestId: string; status: "ready" | "empty"; riskFlags: RiskFlag[] }> {
  const repo = await prisma.repo.findUniqueOrThrow({ where: { id: repoId } });
  if (!repo.aiEnabled) {
    throw new DigestError(`AI is not enabled for ${repo.owner}/${repo.name}`);
  }

  const branch = await prisma.branch.findUnique({ where: { repoId_name: { repoId, name: branchName } } });
  if (!branch) throw new DigestError(`branch ${branchName} not found`);
  if (!branch.baseSha || !branch.headSha) {
    throw new DigestError(`branch ${branchName} has no materialized base/head — nothing to diff`);
  }

  const token = await resolveSyncToken(repo);
  if (!token) throw new DigestError(`no usable GitHub token for ${repo.owner}/${repo.name}`);

  // Fetched once, ahead of the shared pipeline (which normally does its own
  // fetch), specifically to read the head commit's timestamp for windowEnd
  // before the Digest row can even be created — same compare call the
  // pipeline would make anyway, so no extra request.
  const diff = await fetchRangeDiff(getOctokit(token), repo.owner, repo.name, branch.baseSha, branch.headSha);
  if (diff.commits.length === 0) {
    throw new DigestError(`branch ${branchName} has no commits in its base...head range`);
  }

  // Both ends read off the diff's own commit timestamps (GitHub's
  // oldest-first order), not branch.createdAt — that field is Branchlume's
  // own sync bookkeeping, not a git timestamp, and can land after a commit's
  // real authored date (e.g. a repo whose full history was backfilled in one
  // burst, where every branch's createdAt clusters within minutes regardless
  // of the branch's actual git history span). Mixing clocks produced an
  // inverted window during verification — windowEnd earlier than
  // windowStart — so both sides now come from the same source.
  const windowStart = diff.commits[0].timestamp;
  const windowEnd = diff.commits[diff.commits.length - 1].timestamp;

  const digest = await prisma.digest.upsert({
    where: { repoId_branch_windowStart_windowEnd: { repoId, branch: branchName, windowStart, windowEnd } },
    create: { repoId, branch: branchName, windowStart, windowEnd, status: "pending" },
    update: { status: "pending", error: null },
  });

  const commits: PromptCommit[] = diff.commits.map((c) => ({
    sha: c.sha,
    messageSummary: c.message,
    authorLogin: c.authorLogin,
    timestamp: c.timestamp,
  }));

  return runDigestPipeline({
    repo,
    digestId: digest.id,
    userId,
    promptCommits: commits,
    commitCount: commits.length,
    baseSha: branch.baseSha,
    headSha: branch.headSha,
    windowStart,
    windowEnd,
  });
}
