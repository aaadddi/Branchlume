// Deterministic risk detection over a diff — no LLM, no extra cost. Runs
// against the same RangeDiff the digest narrative already fetched (lib/diffs.ts),
// so this is pure computation on data already in memory.
//
// Rules find *candidates*; they don't explain them. "This migration drops a
// column" is a job for a model reading the actual SQL, which is future work
// (ROADMAP.md R3) — what ships here is "this file is the kind of file that
// causes incidents," which is still real signal: GitHub already tells you
// when CI fails, but nothing today tells you a migration shipped with no
// test changes before it fails at 3am.
import type { RangeDiff } from "./diffs.ts";

export type RiskSeverity = "high" | "medium";

export type RiskFlag = {
  rule: string;
  severity: RiskSeverity;
  label: string;
  files: string[];
};

const MIGRATION_PATH = /(^|\/)prisma\/migrations\/.*\.sql$/;
// Deliberately narrow to actual data/schema loss — "drop table", "drop
// column", "rename table/column". "DROP CONSTRAINT" is excluded on purpose:
// Prisma emits drop-then-readd-constraint for routine FK/cascade changes
// (e.g. turning on onDelete: Cascade), which touches zero rows and would
// otherwise false-positive as "destructive" on some of the most benign
// migrations in the history.
const DESTRUCTIVE_SQL = /\bdrop\s+(table|column)\b|\brename\s+(table|column)\b/i;
// Only worth flagging when there's no DEFAULT to backfill existing rows —
// that's the shape that fails against real data, not just an empty table.
//
// Scoped to a SINGLE statement with [^;], which is load-bearing. The previous
// version used [\s\S] and a lazy quantifier, so on a migration whose ALTER
// TABLE *did* carry a DEFAULT the engine simply backtracked and matched a NOT
// NULL inside a following CREATE TABLE — where NOT NULL is entirely safe,
// because the table is new and empty. Both migrations added in this session
// tripped it that way. A rule that fires on `ADD COLUMN ... NOT NULL DEFAULT
// 'free'` is worse than no rule: it is the false positive that teaches people
// to stop reading warnings.
const NOT_NULL_NO_DEFAULT = /\balter\s+table\b[^;]*?\bnot\s+null\b(?![^;]{0,40}\bdefault\b)/i;

const AUTH_PATH = /(^|\/)(src\/)?(auth|lib\/(auth|session|crypto|user-github|github-app))[^/]*\.(ts|tsx|js)$/i;

const CI_DEPLOY_PATH = /(^|\/)(\.github\/workflows\/|Dockerfile|docker-compose\.ya?ml|next\.config\.(ts|js)|prisma\.config\.ts)/;

const TEST_PATH = /\.(test|spec)\.(ts|tsx|js|jsx)$|(^|\/)__tests__\//;

const LOCKFILE_PATH = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb)$/;

/** Above this, a diff with no test file touched is worth flagging — below it, most PRs have no tests and that's normal noise, not signal. */
const LARGE_DIFF_LINES = 150;

function pushFlag(flags: RiskFlag[], rule: string, severity: RiskSeverity, label: string, filename: string) {
  const existing = flags.find((f) => f.rule === rule);
  if (existing) existing.files.push(filename);
  else flags.push({ rule, severity, label, files: [filename] });
}

export function detectRiskSignals(diff: RangeDiff): RiskFlag[] {
  const flags: RiskFlag[] = [];
  let touchedTest = false;

  for (const f of diff.files) {
    if (TEST_PATH.test(f.filename)) touchedTest = true;

    if (MIGRATION_PATH.test(f.filename)) {
      const sql = f.patch ?? "";
      if (DESTRUCTIVE_SQL.test(sql)) {
        pushFlag(flags, "destructive-migration", "high", "Destructive migration (drop/rename)", f.filename);
      } else if (NOT_NULL_NO_DEFAULT.test(sql)) {
        pushFlag(flags, "not-null-no-default", "high", "NOT NULL added with no default — fails against existing rows", f.filename);
      } else {
        pushFlag(flags, "migration", "medium", "Schema migration", f.filename);
      }
    }

    if (AUTH_PATH.test(f.filename)) {
      pushFlag(flags, "auth-path", "medium", "Auth/session/token code touched", f.filename);
    }

    if (CI_DEPLOY_PATH.test(f.filename)) {
      pushFlag(flags, "ci-deploy", "medium", "CI or deploy config changed", f.filename);
    }

    if (f.status === "removed" && TEST_PATH.test(f.filename)) {
      pushFlag(flags, "test-deleted", "high", "Test file deleted", f.filename);
    }

    if (LOCKFILE_PATH.test(f.filename)) {
      pushFlag(flags, "dependency-change", "medium", "Dependency lockfile changed", f.filename);
    }

    // Patch-content rule: a line removed that started a try/catch or a throw,
    // with no corresponding addition anywhere in the same file's patch —
    // a rough proxy for "error handling got weaker here," cheap enough to run
    // per file without a model.
    if (f.patch) {
      const removedGuard = /^-\s*(\}?\s*catch\s*\(|throw\s+)/m.test(f.patch);
      const addedGuard = /^\+\s*(\}?\s*catch\s*\(|throw\s+)/m.test(f.patch);
      if (removedGuard && !addedGuard) {
        pushFlag(flags, "error-handling-removed", "medium", "Error handling (catch/throw) removed", f.filename);
      }
    }
  }

  if (!touchedTest && diff.totalAdditions + diff.totalDeletions > LARGE_DIFF_LINES) {
    flags.push({
      rule: "large-diff-no-tests",
      severity: "medium",
      label: `Large change (+${diff.totalAdditions} -${diff.totalDeletions}) with no test files touched`,
      files: [],
    });
  }

  // High severity first, then by how many files a rule touched — a migration
  // dropping a column matters more than a CI file changing, regardless of
  // which happened to have more files.
  return flags.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "high" ? -1 : 1;
    return b.files.length - a.files.length;
  });
}
