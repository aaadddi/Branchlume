// Who — or what — wrote this commit.
//
// The premise of the whole product is that agents now write code faster than
// humans read it, so "how much of this repo did an agent write, and did anyone
// review it" is a first-class question. Answering it needs no LLM at all:
// it's classification over commit metadata that sync already fetches.
//
// Two independent signals, because agents split into two camps:
//   1. Agents that commit as themselves — a bot identity in author/committer
//      (Devin, Copilot's SWE agent, dependabot).
//   2. Agents that commit as *you* and sign the body — Claude Code stamps a
//      `Co-Authored-By:` trailer while the author stays the human. Headline
//      alone can never see these, which is why Event.messageBody is synced.
import type { AuthorKind, AttributionConfidence } from "../generated/prisma/client.js";

export type Attribution = {
  authorKind: AuthorKind;
  agentName: string | null;
  /**
   * How the kind was arrived at. Null for `human`, which is the fallback rather
   * than a finding — nothing evidences that a human wrote a commit, we simply
   * failed to find evidence that anything else did, and dressing that up as
   * "verified human" would be the same overclaim this field exists to prevent.
   */
  confidence: AttributionConfidence | null;
};

/**
 * Matched against `Co-Authored-By:` trailers (and other body markers). Ordered
 * most-specific first — "claude" would otherwise also match "claude-code".
 */
const AGENT_TRAILER_PATTERNS: Array<{ re: RegExp; name: string }> = [
  { re: /co-authored-by:.*claude/i, name: "Claude" },
  { re: /co-authored-by:.*\bcursor\b/i, name: "Cursor" },
  { re: /co-authored-by:.*copilot/i, name: "Copilot" },
  { re: /co-authored-by:.*\bdevin\b/i, name: "Devin" },
  { re: /co-authored-by:.*\bcodex\b/i, name: "Codex" },
  { re: /co-authored-by:.*\baider\b/i, name: "Aider" },
  { re: /co-authored-by:.*windsurf/i, name: "Windsurf" },
  // Not a trailer, but Claude Code's own PR-body signature.
  { re: /generated with \[?claude code/i, name: "Claude" },
];

/** Login patterns for agents that commit under their own identity. */
const AGENT_LOGIN_PATTERNS: Array<{ re: RegExp; name: string }> = [
  { re: /^claude(-code)?(\[bot\])?$/i, name: "Claude" },
  { re: /^cursor(agent)?(\[bot\])?$/i, name: "Cursor" },
  { re: /copilot.*\[bot\]$/i, name: "Copilot" },
  { re: /^devin.*\[bot\]$/i, name: "Devin" },
  { re: /^codex.*\[bot\]$/i, name: "Codex" },
  { re: /^sweep.*\[bot\]$/i, name: "Sweep" },
];

/**
 * Automation that isn't an AI agent. Kept separate from `agent` deliberately:
 * lumping dependabot in with Claude would inflate the one number this feature
 * exists to report, and a dependency bump is not the thing anyone is worried
 * about going unreviewed.
 */
const BOT_LOGIN_PATTERN = /\[bot\]$|^(dependabot|renovate|github-actions|semantic-release|greenkeeper)$/i;

/** Bot commits often carry a noreply address rather than a bot login. */
const BOT_EMAIL_PATTERN = /^\d+\+[^@]*\[bot\]@users\.noreply\.github\.com$|@(dependabot|renovate)\./i;

export function classifyCommit(input: {
  messageSummary?: string | null;
  messageBody?: string | null;
  authorLogin?: string | null;
  authorEmail?: string | null;
  committerLogin?: string | null;
}): Attribution {
  // Body trailers win over identity. A Claude Code commit is authored by the
  // human who ran it and committed under their name — treating that as
  // "human" would report the exact opposite of the truth.
  const text = `${input.messageSummary ?? ""}\n${input.messageBody ?? ""}`;
  for (const { re, name } of AGENT_TRAILER_PATTERNS) {
    if (re.test(text)) return { authorKind: "agent", agentName: name, confidence: "verified" };
  }

  for (const login of [input.authorLogin, input.committerLogin]) {
    if (!login) continue;
    for (const { re, name } of AGENT_LOGIN_PATTERNS) {
      if (re.test(login)) return { authorKind: "agent", agentName: name, confidence: "verified" };
    }
  }

  for (const login of [input.authorLogin, input.committerLogin]) {
    if (login && BOT_LOGIN_PATTERN.test(login)) return { authorKind: "bot", agentName: null, confidence: "verified" };
  }
  if (input.authorEmail && BOT_EMAIL_PATTERN.test(input.authorEmail)) {
    return { authorKind: "bot", agentName: null, confidence: "verified" };
  }

  return { authorKind: "human", agentName: null, confidence: null };
}

/**
 * Cadence inference: the second tier, and the reason the confidence field
 * exists at all.
 *
 * classifyCommit sees one commit and can only report what that commit states
 * about itself. An agent run that leaves no trailer and commits under the
 * human's own identity is invisible to it — but not to a look across
 * neighbours, because the giveaway is rhythm. Several substantial commits by
 * one author, minutes apart, sustained: a person pauses to read, run something,
 * get coffee. A loop does not.
 *
 * This is circumstantial and is labelled as such everywhere it surfaces. It is
 * deliberately conservative — a false "inferred agent" on someone's genuine
 * focused hour is worse than missing an agent run, because the number this
 * feeds is the one people quote.
 */
export type BurstCommit = { sha: string; authorLogin: string | null; timestamp: Date; authorKind: AuthorKind | null };

/** Tuned to be hard to hit by accident: five commits inside half an hour, all by one person. */
const BURST_MIN_COMMITS = 5;
const BURST_WINDOW_MINUTES = 30;

/**
 * Returns the shas that sit inside an agent-shaped burst.
 *
 * Only considers commits currently classified `human` — a trailer already
 * settled the question for anything else, and cadence must never override
 * stated evidence.
 */
export function detectAgentBursts(commits: BurstCommit[]): Set<string> {
  const byAuthor = new Map<string, BurstCommit[]>();
  for (const c of commits) {
    if (c.authorKind !== "human" || !c.authorLogin) continue;
    byAuthor.set(c.authorLogin, [...(byAuthor.get(c.authorLogin) ?? []), c]);
  }

  const inBurst = new Set<string>();
  for (const [, authored] of byAuthor) {
    const sorted = [...authored].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    // Sliding window rather than fixed buckets: a burst straddling a bucket
    // boundary is still a burst, and bucketing would miss half of them.
    let start = 0;
    for (let end = 0; end < sorted.length; end++) {
      while (
        sorted[end].timestamp.getTime() - sorted[start].timestamp.getTime() >
        BURST_WINDOW_MINUTES * 60 * 1000
      ) {
        start++;
      }
      if (end - start + 1 >= BURST_MIN_COMMITS) {
        for (let i = start; i <= end; i++) inBurst.add(sorted[i].sha);
      }
    }
  }
  return inBurst;
}
