// "What is likely to break?" (AI-FEATURES.md feature 12).
//
// The last feature built, and the one held back longest, for the reason the
// plan gave: false positives here destroy trust in everything else on the page.
// A summary that is occasionally vague costs a reader a click. A risk warning
// that is occasionally invented costs them the habit of reading warnings.
//
// So the rule from ROADMAP.md R3 is enforced structurally rather than by
// instruction: THE MODEL IS NEVER THE DETECTOR. Every band below is computed
// from signals that already existed — risk flags over the diff, historical
// coupling, test gaps, review coverage — and the model is handed the flagged
// areas and asked only to say, in one sentence, what the signals mean. It
// cannot raise a risk, cannot promote a band, and cannot flag an area no rule
// flagged. Rules give recall and cost control; the model gives the sentence.
//
// Relative .ts imports, not @/ aliases: reachable from the standalone worker.
import { prisma } from "./prisma.ts";
import { fetchRangeDiff } from "./diffs.ts";
import { detectRiskSignals } from "./risk-signals.ts";
import { coupledFiles, distinctivePaths, isTestPath, areaOf } from "./commit-files.ts";
import { getOctokit } from "./github-sync.ts";
import { resolveSyncToken } from "./user-github.ts";
import { runInsight, hashInput, InsightError } from "./insights.ts";
import type { JsonSchema } from "./llm.ts";

export const BREAK_RISK_PROMPT_VERSION = 1;

export type RiskBand = "high" | "medium" | "low";

/** One reason an area was flagged. Every entry is a fact with a number or a path behind it. */
export type RiskSignal = {
  code: "destructive-migration" | "auth-path" | "ci-deploy" | "test-deleted" | "error-handling" | "no-tests" | "high-coupling" | "unreviewed" | "large-change";
  detail: string;
  weight: number;
};

export type RiskArea = {
  area: string;
  band: RiskBand;
  score: number;
  changedFiles: string[];
  signals: RiskSignal[];
  /** One sentence from the model. Null until generated, or when generation is unavailable. */
  explanation: string | null;
};

export type BreakRiskView = {
  branch: string;
  areas: RiskArea[];
  /** True when nothing tripped a rule. The common case, and it must read as reassurance rather than absence. */
  clean: boolean;
  cached: boolean;
};

/**
 * Weights, in one place so the whole risk model can be read at once.
 *
 * These are judgement, not measurement — nothing has calibrated them. They are
 * ordered by how often each signal precedes an actual incident in the author's
 * experience, which is a weak basis and is why the bands are shown with their
 * reasons rather than as a number. When feedback accumulates on this feature,
 * these are the first thing to revisit.
 */
const WEIGHTS = {
  // Six, not five, so it clears HIGH_AT alone. A migration that drops data or
  // adds NOT NULL with no default is the canonical "this fails at 3am against
  // real rows" change; needing a second signal to reach High meant it only got
  // there when something incidental happened to be present too. Found when
  // gating the always-on `unreviewed` signal dropped exactly this case from
  // High to Medium — the band had been right by accident.
  destructiveMigration: 6,
  authPath: 4,
  testDeleted: 4,
  errorHandling: 3,
  ciDeploy: 2,
  noTests: 2,
  highCoupling: 2,
  unreviewed: 1,
  largeChange: 1,
} as const;

const HIGH_AT = 6;
const MEDIUM_AT = 3;
/** A file that changes with this one most of the time. Below this, co-change is coincidence. */
const COUPLING_RATE = 0.5;

const RESPONSE_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    areas: {
      type: "array",
      description: "One entry per flagged area, in the order given. Never add, remove, or reorder areas.",
      items: {
        type: "object",
        properties: {
          area: { type: "string", description: "Echo the area name exactly as given." },
          explanation: {
            type: "string",
            description:
              "ONE sentence saying what the listed signals mean for this area, in terms of what could go wrong. Use only the signals given, and name their numbers. Hedge: 'worth checking', 'could', 'may'. Never assert that something IS broken.",
          },
        },
      },
    },
  },
  required: ["areas"],
};

const SYSTEM_INSTRUCTION = `You explain pre-computed risk signals about a code change to the person deciding whether to merge it.

The rules are absolute:
- You are NOT detecting risk. Every area and band was computed before you saw it. Explain what the given signals mean; never introduce a concern the signals do not support, and never say an area is riskier or safer than its band.
- Use only the signals listed for each area, and cite their actual numbers.
- HEDGE. "Worth checking", "could", "may". Never state that something is broken, will break, or is a bug — you are reading file paths and counts, not running the code.
- One sentence per area. No preamble, no summary, no recommendations beyond what to look at.
- Plain language. Never use: comprehensive, robust, seamless, significantly, various, enhanced, leverage.`;

/**
 * Computes risk bands for a branch. No model involved.
 *
 * Exported separately so the UI can render bands and reasons even when the
 * explanation is unavailable — out of quota, AI off, or a free plan. The
 * signals are the substance; the sentence is a convenience.
 */
export async function computeRiskAreas(repoId: string, branchName: string): Promise<RiskArea[]> {
  const repo = await prisma.repo.findUniqueOrThrow({ where: { id: repoId } });
  const branch = await prisma.branch.findUnique({ where: { repoId_name: { repoId, name: branchName } } });
  if (!branch?.baseSha || !branch.headSha) throw new InsightError(`branch ${branchName} has no diff range`);

  const token = await resolveSyncToken(repo);
  if (!token) throw new InsightError(`no usable GitHub token for ${repo.owner}/${repo.name}`);

  const diff = await fetchRangeDiff(getOctokit(token), repo.owner, repo.name, branch.baseSha, branch.headSha);
  const flags = detectRiskSignals(diff);
  const changedPaths = diff.files.map((f) => f.filename);
  const touchedTests = changedPaths.some(isTestPath);

  const pr = await prisma.pullRequest.findFirst({
    where: { repoId, headRefName: branchName },
    orderBy: { createdAt: "desc" },
    select: { reviewDecision: true, changedFiles: true },
  });
  // Explicit null check, not `!== "APPROVED"` — SQL's three-valued logic bit
  // this exact comparison once already in attribution-queries.ts, and the same
  // mistake in plain JS would silently treat "never reviewed" as reviewed.
  //
  // Gated on the repository actually practising review. In a repo where nothing
  // is ever approved, "unreviewed" fires on every branch, adds its weight to
  // every flagged area, and discriminates nothing — a signal that never varies
  // is not a signal, it is a constant that quietly promotes Low bands to
  // Medium. Only counted where being unreviewed makes a change unusual.
  const approvedEver = await prisma.pullRequest.count({
    where: { repoId, reviewDecision: "APPROVED" },
  });
  const repoReviews = approvedEver > 0;
  const unreviewed = repoReviews && pr ? pr.reviewDecision !== "APPROVED" : false;

  // Grouped by area rather than by file: "src/auth is risky" is actionable and
  // "these nine files are each slightly risky" is not.
  const byArea = new Map<string, string[]>();
  for (const path of changedPaths) {
    const area = areaOf(path);
    byArea.set(area, [...(byArea.get(area) ?? []), path]);
  }

  const areas: RiskArea[] = [];
  for (const [area, files] of byArea) {
    const signals: RiskSignal[] = [];
    const inArea = (p: string) => areaOf(p) === area;

    // Coupling is computed PER AREA, seeded only by that area's own files.
    // Computing it once across the whole change and attributing the result to
    // every area reported the same fan-out number for src/lib and src/workers
    // on a branch where their couplings have nothing to do with each other —
    // a number that looks specific and is not.
    const coupled = await coupledFiles(repoId, await distinctivePaths(repoId, files), 20);

    for (const flag of flags) {
      const hits = flag.files.filter(inArea);
      if (hits.length === 0 && flag.files.length > 0) continue;
      switch (flag.rule) {
        case "destructive-migration":
        case "not-null-no-default":
          signals.push({ code: "destructive-migration", detail: `${flag.label} (${hits.join(", ")})`, weight: WEIGHTS.destructiveMigration });
          break;
        case "auth-path":
          signals.push({ code: "auth-path", detail: `auth or session code changed: ${hits.join(", ")}`, weight: WEIGHTS.authPath });
          break;
        case "test-deleted":
          signals.push({ code: "test-deleted", detail: `test file deleted: ${hits.join(", ")}`, weight: WEIGHTS.testDeleted });
          break;
        case "error-handling-removed":
          signals.push({ code: "error-handling", detail: `error handling removed in ${hits.join(", ")}`, weight: WEIGHTS.errorHandling });
          break;
        case "ci-deploy":
          signals.push({ code: "ci-deploy", detail: `CI or deploy config changed: ${hits.join(", ")}`, weight: WEIGHTS.ciDeploy });
          break;
      }
    }

    // Files that usually travel with this area's files but did not this time.
    // The highest-signal thing CommitFile makes possible: not "this is big" but
    // "this normally comes with something that is missing".
    const areaCoupled = coupled.filter((c) => c.outOf > 0 && c.together / c.outOf >= COUPLING_RATE);
    const missingTests = areaCoupled.filter((c) => isTestPath(c.path) && !changedPaths.includes(c.path));
    if (!touchedTests && missingTests.length > 0) {
      signals.push({
        code: "no-tests",
        detail: `${missingTests.length} test file${missingTests.length === 1 ? "" : "s"} that usually change with these did not: ${missingTests.map((t) => t.path).join(", ")}`,
        weight: WEIGHTS.noTests,
      });
    }

    const fanOut = areaCoupled.filter((c) => !changedPaths.includes(c.path));
    if (fanOut.length >= 5) {
      signals.push({
        code: "high-coupling",
        // Names two of them. "8 files" is a claim the reader cannot check;
        // "8 files including x and y" is one they can.
        detail: `${fanOut.length} files usually change alongside ${area} and did not, including ${fanOut.slice(0, 2).map((f) => f.path).join(" and ")}`,
        weight: WEIGHTS.highCoupling,
      });
    }

    if (signals.length > 0 && unreviewed) {
      signals.push({ code: "unreviewed", detail: "no approving review recorded on the pull request", weight: WEIGHTS.unreviewed });
    }
    if (signals.length > 0 && files.length >= 10) {
      signals.push({ code: "large-change", detail: `${files.length} files changed in this area`, weight: WEIGHTS.largeChange });
    }

    // An area with no signals is not "low risk", it is unflagged — and saying
    // nothing about it is more honest than giving it a band.
    if (signals.length === 0) continue;

    const score = signals.reduce((n, s) => n + s.weight, 0);
    areas.push({
      area,
      band: score >= HIGH_AT ? "high" : score >= MEDIUM_AT ? "medium" : "low",
      score,
      changedFiles: files,
      signals,
      explanation: null,
    });
  }

  return areas.sort((a, b) => b.score - a.score);
}

export const riskSubjectKey = (branch: string, areas: RiskArea[]) =>
  `${branch}@${hashInput(areas.map((a) => `${a.area}:${a.band}:${a.signals.map((s) => s.code).join(",")}`).join("|"))}`;

/**
 * Whether every file path in an explanation was actually in front of the model.
 *
 * This is not paranoia. On the first live run, an area whose single signal
 * named one migration came back explained as two — the model added a second,
 * real-looking migration filename that was never in its input. Prompt
 * instructions do not reliably prevent that, and a fabricated path in a risk
 * warning is the precise failure that makes people stop trusting warnings.
 *
 * Fails CLOSED: an explanation naming anything unknown is dropped entirely
 * rather than repaired, and the area degrades to its computed band and raw
 * signals — a state the UI already renders, and one that is never wrong.
 */
function mentionsOnlyKnownPaths(explanation: string, area: RiskArea): boolean {
  const known = new Set<string>(area.changedFiles);
  for (const signal of area.signals) {
    // Signal details embed paths in prose, so pull them out the same way.
    for (const m of signal.detail.matchAll(/[\w./-]+\.[a-z]{1,5}\b/gi)) known.add(m[0]);
  }
  for (const m of explanation.matchAll(/[\w./-]+\.[a-z]{1,5}\b/gi)) {
    const path = m[0];
    // Only judge things that look like real paths. A bare "migration.sql" or a
    // sentence-ending word is not a claim about a specific file.
    if (!path.includes("/")) continue;
    if (!known.has(path)) return false;
  }
  return true;
}

export async function generateBreakRisk(
  repoId: string,
  branchName: string,
  userId: string | null = null,
  evalOpts: { evalMode?: boolean; model?: string } = {}
): Promise<BreakRiskView> {
  const repo = await prisma.repo.findUniqueOrThrow({ where: { id: repoId } });
  if (!repo.aiEnabled) throw new InsightError(`AI is not enabled for ${repo.owner}/${repo.name}`);

  const areas = await computeRiskAreas(repoId, branchName);
  if (areas.length === 0) return { branch: branchName, areas: [], clean: true, cached: false };

  const rendered = areas
    .map((a) => `${a.area} [${a.band.toUpperCase()}]\n${a.signals.map((s) => `  - ${s.detail}`).join("\n")}`)
    .join("\n\n");

  const prompt = [
    `Repository: ${repo.owner}/${repo.name}`,
    `Branch: ${branchName}`,
    ``,
    `Areas already flagged, with the signals that flagged them. Explain each; do not add or remove any:`,
    ``,
    rendered,
  ].join("\n");

  const { body, cached } = await runInsight<{ areas: Array<{ area: string; explanation: string }> }>({
    repoId,
    kind: "break_risk",
    // Its own bucket rather than borrowing `impact`. They answer adjacent
    // questions, but a metering table where one kind is counted under another
    // kind's name is a table nobody can read six months later.
    meteredAs: "break_risk",
    subjectType: "branch_risk",
    subjectKey: riskSubjectKey(branchName, areas),
    promptVersion: BREAK_RISK_PROMPT_VERSION,
    prompt,
    schema: RESPONSE_SCHEMA,
    systemInstruction: SYSTEM_INSTRUCTION,
    userId,
    ...evalOpts,
  });

  // Explanations are matched back by area name and dropped if they do not
  // match. The model cannot introduce an area this way, only fail to explain
  // one — which degrades to a band with its raw signals, the state the UI
  // already renders for a free plan.
  const byName = new Map((body.areas ?? []).map((a) => [a.area, a.explanation]));
  return {
    branch: branchName,
    areas: areas.map((a) => {
      const explanation = byName.get(a.area) ?? null;
      return { ...a, explanation: explanation && mentionsOnlyKnownPaths(explanation, a) ? explanation : null };
    }),
    clean: false,
    cached,
  };
}
