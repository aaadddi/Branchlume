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
import type { AuthorKind } from "../generated/prisma/client.js";

export type Attribution = { authorKind: AuthorKind; agentName: string | null };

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
    if (re.test(text)) return { authorKind: "agent", agentName: name };
  }

  for (const login of [input.authorLogin, input.committerLogin]) {
    if (!login) continue;
    for (const { re, name } of AGENT_LOGIN_PATTERNS) {
      if (re.test(login)) return { authorKind: "agent", agentName: name };
    }
  }

  for (const login of [input.authorLogin, input.committerLogin]) {
    if (login && BOT_LOGIN_PATTERN.test(login)) return { authorKind: "bot", agentName: null };
  }
  if (input.authorEmail && BOT_EMAIL_PATTERN.test(input.authorEmail)) {
    return { authorKind: "bot", agentName: null };
  }

  return { authorKind: "human", agentName: null };
}
