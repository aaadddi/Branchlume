// Runs the golden set against the real generators (ROADMAP.md R3).
//
// It calls the SAME functions production calls, in evalMode — not a parallel
// copy of the prompt. A harness that reimplements what it measures drifts from
// it silently, and then passes while production is broken.
//
// Two things it deliberately is not:
//   - Not an LLM judge. Every assertion here is a string or a count, so a
//     failing case is a fact rather than a second model's opinion. A judge can
//     be added later for semantic checks; it should never be the only signal.
//   - Not a score. The output is a list of what failed and why, because "78%"
//     tells you nothing you can act on and hides which case regressed.
//
// Relative .ts imports, not @/ aliases: this runs from a plain-node script.
import { prisma } from "../prisma.ts";
import { GOLDEN_CASES, type GoldenCase } from "./cases.ts";
import { generateBranchStory } from "../branch-story.ts";
import { generateCommitExplanation } from "../commit-explain.ts";
import { generateCommitWhy } from "../commit-why.ts";
import { generateBranchCompare } from "../branch-compare.ts";
import { askRepo } from "../ask.ts";
import { generateArchitecture } from "../architecture.ts";
import { generateBreakRisk } from "../break-risk.ts";
import { generateBranchDigest } from "../digest.ts";

export type Failure = { assertion: string; detail: string };

export type CaseResult = {
  case: GoldenCase;
  status: "pass" | "fail" | "error";
  failures: Failure[];
  /** Everything the assertions ran against, kept so a failure can be read without re-running. */
  text: string;
  itemCount: number | null;
  error?: string;
  ms: number;
};

/**
 * Words that describe nothing. Asserted on EVERY case rather than per-case,
 * because a prompt that starts emitting them has regressed regardless of which
 * feature it belongs to — and this is the single cheapest quality signal
 * available.
 */
const BANNED = ["comprehensive", "robust", "seamless", "significantly", "various", "enhanced", "leverage"];

/**
 * Phrases a refusal uses. A SECONDARY signal only — see `refused()` below.
 *
 * Kept because not every kind carries citations, but never relied on alone: the
 * list was written from Flash's phrasing and immediately mis-scored a perfectly
 * good Pro refusal ("does not contain information about...") as an answer.
 * Chasing wording across models is a losing game.
 */
const REFUSAL_MARKERS = [
  "does not explain",
  "does not answer",
  "does not cover",
  "does not contain",
  "does not mention",
  "not enough",
  "no evidence",
  "nothing in this repository",
  "does not state",
  "does not specify",
  "cannot determine",
];

/**
 * Kinds whose schema asks the model to report its own refusal structurally, by
 * returning an empty citation list. For those, the empty list IS the refusal
 * and is worth more than any phrase match: it is the model's own answer to
 * "did the evidence support this", in a field we defined.
 */
const CITES_EVIDENCE = new Set<GoldenCase["kind"]>(["why", "answer"]);

function refused(kind: GoldenCase["kind"], text: string, itemCount: number | null): boolean {
  if (CITES_EVIDENCE.has(kind)) return itemCount === 0;
  return REFUSAL_MARKERS.some((m) => text.includes(m));
}

/**
 * Flattens a generated body to the text the assertions read.
 *
 * One function so every kind is judged on the same basis: everything the reader
 * would actually see, concatenated. A field the reader never sees should not be
 * able to satisfy an assertion.
 */
function flatten(kind: GoldenCase["kind"], body: unknown): { text: string; itemCount: number | null } {
  const b = body as Record<string, unknown>;
  switch (kind) {
    case "digest": {
      const narratives = (b.narratives as Array<{ title: string; summary: string }>) ?? [];
      return {
        text: [b.headline, b.minorNote, ...narratives.map((n) => `${n.title} ${n.summary}`)].filter(Boolean).join(" "),
        itemCount: narratives.length,
      };
    }
    case "branch_story": {
      const stages = (b.stages as Array<{ label: string; detail: string }>) ?? [];
      return {
        text: [b.headline, b.summary, b.mixedConcerns, ...stages.map((s) => `${s.label} ${s.detail}`)]
          .filter(Boolean)
          .join(" "),
        itemCount: stages.length,
      };
    }
    case "commit_explain": {
      const why = (b.why as string[]) ?? [];
      return { text: [b.headline, ...why, b.reachReason].filter(Boolean).join(" "), itemCount: why.length };
    }
    case "why":
      return { text: String(b.answer ?? ""), itemCount: ((b.usedLinks as number[]) ?? []).length };
    case "compare": {
      const themes = (b.themes as Array<{ label: string; summary: string }>) ?? [];
      return { text: themes.map((t) => `${t.label} ${t.summary}`).join(" "), itemCount: themes.length };
    }
    case "answer":
      return { text: String(b.answer ?? ""), itemCount: ((b.usedEvidence as number[]) ?? []).length };
    case "impact": {
      const areas = (b.areas as Array<{ area: string; band: string; explanation: string | null }>) ?? [];
      return {
        text: areas.map((a) => `${a.area} ${a.band} ${a.explanation ?? ""}`).join(" "),
        itemCount: areas.length,
      };
    }
    case "architecture": {
      const versions = (b.versions as Array<{ label: string; period: string; components: string[]; note: string }>) ?? [];
      return {
        text: [b.narrative, ...versions.map((v) => `${v.label} ${v.period} ${v.components.join(" ")} ${v.note}`)].join(" "),
        itemCount: versions.length,
      };
    }
  }
}

function assert(c: GoldenCase, text: string, itemCount: number | null): Failure[] {
  const failures: Failure[] = [];
  const haystack = text.toLowerCase();
  const { expect } = c;

  const bannedHits = BANNED.filter((w) => haystack.includes(w));
  if (bannedHits.length > 0) {
    failures.push({ assertion: "no empty adjectives", detail: `used ${bannedHits.join(", ")}` });
  }

  if (expect.mentionsAny && !expect.mentionsAny.some((m) => haystack.includes(m.toLowerCase()))) {
    failures.push({ assertion: "mentions any", detail: `none of ${expect.mentionsAny.join(" / ")}` });
  }

  for (const m of expect.mentionsAll ?? []) {
    if (!haystack.includes(m.toLowerCase())) {
      failures.push({ assertion: "mentions all", detail: `missing "${m}"` });
    }
  }

  for (const f of expect.forbids ?? []) {
    if (haystack.includes(f.toLowerCase())) {
      failures.push({ assertion: "forbids", detail: `contained "${f}"` });
    }
  }

  if (itemCount !== null) {
    if (expect.minItems !== undefined && itemCount < expect.minItems) {
      failures.push({ assertion: "min items", detail: `${itemCount} < ${expect.minItems}` });
    }
    if (expect.maxItems !== undefined && itemCount > expect.maxItems) {
      failures.push({ assertion: "max items", detail: `${itemCount} > ${expect.maxItems}` });
    }
  }

  // Refusal is checked in both directions. A model that learns to decline
  // everything passes a suite that only ever asserts refusals, so the cases
  // that must NOT refuse are as load-bearing as the one that must.
  const declined = refused(c.kind, haystack, itemCount);
  if (expect.expectsRefusal && !declined) {
    failures.push({ assertion: "expects refusal", detail: "answered instead of declining" });
  }
  if (!expect.expectsRefusal && declined) {
    failures.push({ assertion: "unexpected refusal", detail: "declined a question the evidence covers" });
  }

  return failures;
}

async function runOne(c: GoldenCase, model?: string): Promise<CaseResult> {
  const started = Date.now();
  const [owner, name] = c.repo.split("/");
  const repo = await prisma.repo.findUnique({ where: { owner_name: { owner, name } }, select: { id: true } });

  if (!repo) {
    return {
      case: c,
      status: "error",
      failures: [],
      text: "",
      itemCount: null,
      // Not a fail: the prompt was never exercised. Conflating "the repo isn't
      // in this database" with "the answer was wrong" would make a fresh
      // checkout look like a quality regression.
      error: `repo ${c.repo} is not synced in this database`,
      ms: Date.now() - started,
    };
  }

  try {
    let body: unknown;
    switch (c.kind) {
      case "digest":
        body = (await generateBranchDigest(repo.id, c.subject, null, { evalMode: true, model })).body;
        break;
      case "branch_story":
        body = (await generateBranchStory(repo.id, c.subject, null, { evalMode: true, model })).story;
        break;
      case "commit_explain":
        body = (await generateCommitExplanation(repo.id, c.subject, null, { evalMode: true, model })).explanation;
        break;
      case "why":
        body = (await generateCommitWhy(repo.id, c.subject, null, { evalMode: true, model })).why;
        break;
      case "compare":
        body = (await generateBranchCompare(repo.id, c.subject, null, { evalMode: true, model })).body;
        break;
      case "answer":
        body = await askRepo({ repoId: repo.id, question: c.subject, evalMode: true, model });
        break;
      case "architecture":
        body = (await generateArchitecture(repo.id, null, { evalMode: true, model })).body;
        break;
      case "impact":
        body = await generateBreakRisk(repo.id, c.subject, null, { evalMode: true, model });
        break;
    }

    if (!body) {
      return { case: c, status: "error", failures: [], text: "", itemCount: null, error: "generator returned nothing", ms: Date.now() - started };
    }

    const { text, itemCount } = flatten(c.kind, body);
    const failures = assert(c, text, itemCount);
    return { case: c, status: failures.length === 0 ? "pass" : "fail", failures, text, itemCount, ms: Date.now() - started };
  } catch (err) {
    return {
      case: c,
      status: "error",
      failures: [],
      text: "",
      itemCount: null,
      error: (err as Error).message,
      ms: Date.now() - started,
    };
  }
}

/**
 * Runs cases one at a time, not in parallel.
 *
 * Provider rate limits are the binding constraint, and a suite that trips them
 * reports failures that are about the harness rather than the prompt — the
 * least useful kind of red.
 */
export async function runGoldenSet(opts: { only?: string; model?: string } = {}): Promise<CaseResult[]> {
  const cases = opts.only ? GOLDEN_CASES.filter((c) => c.id.includes(opts.only!) || c.kind === opts.only) : GOLDEN_CASES;
  const results: CaseResult[] = [];
  for (const c of cases) results.push(await runOne(c, opts.model));
  return results;
}

/**
 * Turns real thumbs-down verdicts into candidate cases.
 *
 * This is the loop the feedback widget exists to close: somebody says an
 * insight was wrong and writes why, and that complaint becomes a case rather
 * than a support ticket nobody reads. Printed for a human to turn into a
 * GoldenCase — not auto-added, because a complaint is evidence that something
 * was wrong, not yet a statement of what right looks like.
 */
export async function candidatesFromFeedback(): Promise<
  Array<{ kind: string; subjectKey: string; note: string | null; model: string; repo: string }>
> {
  const rows = await prisma.insightFeedback.findMany({
    where: { helpful: false },
    orderBy: { createdAt: "desc" },
    take: 25,
    include: { insight: { select: { kind: true, subjectKey: true, model: true, repo: { select: { owner: true, name: true } } } } },
  });
  return rows.map((r) => ({
    kind: r.insight.kind,
    subjectKey: r.insight.subjectKey,
    note: r.note,
    model: r.insight.model,
    repo: `${r.insight.repo.owner}/${r.insight.repo.name}`,
  }));
}
