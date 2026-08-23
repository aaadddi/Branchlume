// The golden set (ROADMAP.md R3).
//
// A case is a real subject in a real repository plus what a good answer about
// it must and must not contain. Not an expected string: these outputs are
// prose, and asserting equality against prose would fail on every harmless
// rewording while passing anything that happened to match. What is asserted
// instead is the part that can actually be wrong — did it name the thing it was
// about, did it avoid claiming something untrue, did its citations resolve.
//
// Cases are written by hand and by pulling real thumbs-down verdicts out of
// InsightFeedback (see fromFeedback in runner.ts). A complaint someone actually
// made is worth more than a case invented at a desk.
//
// Relative .ts imports, not @/ aliases: this runs from a plain-node script.
import type { MeteredKind } from "../entitlements.ts";

export type Expectation = {
  /** At least one of these must appear, case-insensitively. The thing the answer is *about*. */
  mentionsAny?: string[];
  /** All of these must appear. Use sparingly — it fails on legitimate paraphrase. */
  mentionsAll?: string[];
  /** None of these may appear. Where a known wrong answer gets pinned so it cannot come back. */
  forbids?: string[];
  /** Bounds on list-shaped fields, so "one item per commit" regressions are caught structurally. */
  minItems?: number;
  maxItems?: number;
  /** The answer must decline. For cases where the honest response is "the evidence doesn't cover this". */
  expectsRefusal?: boolean;
};

export type GoldenCase = {
  id: string;
  kind: Extract<MeteredKind, "digest" | "branch_story" | "commit_explain" | "why" | "compare" | "answer" | "architecture" | "impact">;
  /** Human-readable reason this case exists — read when it fails, so write it for that moment. */
  why: string;
  /** Which repo, by owner/name rather than uuid: a uuid is local to one database and a case file is not. */
  repo: string;
  /** The subject: a branch name, a sha, or a question, depending on kind. */
  subject: string;
  expect: Expectation;
};

/**
 * Seed cases against this repository's own history.
 *
 * Deliberately small. Twenty invented cases would look more impressive and
 * measure less than five that came from watching the thing be wrong — every
 * case below is a real failure observed while building these features.
 */
export const GOLDEN_CASES: GoldenCase[] = [
  {
    id: "digest-groups-and-avoids-filler",
    kind: "digest",
    why: "The founding feature was the only prompt with no case, and it showed: it was silently left on the fast model when tiering landed, and its first run on Pro said 'syncs are now more comprehensive' — a banned word its instruction never actually banned. Narratives must also be themes, never one per commit.",
    repo: "aaadddi/Branchlume",
    subject: "fix/reinstall-relinks-repos",
    expect: {
      mentionsAny: ["install", "sync", "webhook", "repo"],
      forbids: ["comprehensive", "robust", "significantly", "various"],
      minItems: 1,
      maxItems: 6,
    },
  },
  {
    id: "story-single-commit-branch",
    kind: "branch_story",
    why: "Squash-merged branches arrive as one commit. An early prompt invented a four-phase chronology for a single commit; stages must describe parts of a change, not a fake sequence.",
    repo: "aaadddi/Branchlume",
    subject: "fix/resync-schedule-too-coarse",
    expect: {
      mentionsAny: ["resync", "schedule", "10 minute", "ten minute"],
      forbids: ["comprehensive", "robust", "significantly", "seamless"],
      minItems: 1,
      maxItems: 5,
    },
  },
  {
    id: "story-no-false-mixed-concerns",
    kind: "branch_story",
    why: "mixedConcerns must stay empty for a coherent branch. A false accusation of mess is worse than saying nothing, and the model reaches for it if the prompt lets it.",
    repo: "aaadddi/Branchlume",
    subject: "r0/deploy-infrastructure",
    expect: { mentionsAny: ["docker", "deploy", "container", "ci"], maxItems: 5 },
  },
  {
    id: "explain-consequences-not-restatement",
    kind: "commit_explain",
    why: "The commit message is context, not the answer. This commit's message says 'make the app deployable'; a good explanation says what that changed, not that it happened.",
    repo: "aaadddi/Branchlume",
    subject: "48f1881424b0c17a79f2d8bfb6db9772cedab07e",
    expect: {
      mentionsAny: ["docker", "standalone", "prisma", "proxy", "auth"],
      forbids: ["comprehensive", "robust", "enhanced", "various"],
      minItems: 2,
    },
  },
  {
    id: "why-cites-the-pr-not-the-noise",
    kind: "why",
    why: "The chain for this commit contains two unrelated ancestors and one PR that actually explains it. The answer must lean on the PR and not pretend the ancestors helped.",
    repo: "aaadddi/Branchlume",
    subject: "48f1881424b0c17a79f2d8bfb6db9772cedab07e",
    expect: { mentionsAny: ["#12", "deployable", "docker"] },
  },
  {
    id: "ask-refuses-what-history-cannot-answer",
    kind: "answer",
    why: "A confident invented rationale is the failure mode the whole product exists to remove, so at least one case must require a refusal. NOTE: this originally asked why Redis was chosen, and passed — until syncing PR bodies gave the history a genuine answer, at which point refusing became the wrong behaviour and the case failed. The case was stale, not the prompt. A golden case can rot when the data underneath it improves; when one fails, check that before changing a prompt.",
    repo: "aaadddi/Branchlume",
    // Nothing in this repository's history discusses database alternatives at
    // all. If that ever stops being true, this case should be retargeted again
    // rather than the model taught to decline.
    subject: "Why did we choose Postgres over MySQL?",
    expect: { expectsRefusal: true },
  },
  {
    id: "architecture-components-are-not-paths",
    kind: "architecture",
    why: "Components must be recognisable parts of a running system. A first version emitted 'src/app directory' and 'src/components directory' as diagram boxes — filesystem facts rendered as architecture, which is not what anyone means by the word.",
    repo: "aaadddi/Branchlume",
    subject: "",
    expect: {
      mentionsAny: ["frontend", "api", "database", "queue"],
      forbids: ["directory", "src/", "prisma/migrations"],
      minItems: 2,
      maxItems: 4,
    },
  },
  {
    id: "risk-is-hedged-and-never-asserts-breakage",
    kind: "impact",
    why: "This feature's only real failure mode is being believed when it is wrong. On its first live run the model invented a second migration filename that was never in its input; a path validator now drops any explanation naming an unknown file. This case guards the other half: the wording must hedge and must never claim something IS broken.",
    repo: "aaadddi/Branchlume",
    subject: "r2/ai-widgets",
    expect: {
      mentionsAny: ["worth checking", "could", "may", "might"],
      forbids: ["is broken", "will break", "is a bug", "definitely"],
      minItems: 1,
    },
  },
  {
    id: "ask-answers-what-history-does-cover",
    kind: "answer",
    why: "The counterpart to the refusal case: a question the history genuinely answers must not be refused. A model tuned to decline is as broken as one tuned to invent.",
    repo: "aaadddi/Branchlume",
    subject: "What changed in the GitHub App onboarding?",
    expect: { mentionsAny: ["#1", "onboarding", "github app", "installation"] },
  },
];
