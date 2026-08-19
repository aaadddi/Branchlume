// A visual category per narrative, computed from the files it touched — the
// same deterministic-over-diff approach as risk-signals.ts, for the same
// reason: a Dockerfile change reads as "infra" to any engineer at a glance,
// but that read is invisible in a wall of prose. This makes it a badge
// instead, visible even collapsed.
export type ChangeCategory = "database" | "infra" | "tests" | "dependencies" | "api" | "ui" | "docs" | "backend";

export const CATEGORY_META: Record<ChangeCategory, { label: string; color: string }> = {
  database: { label: "Database", color: "var(--branch-indigo)" },
  infra: { label: "Infra", color: "var(--branch-gold)" },
  tests: { label: "Tests", color: "var(--success)" },
  dependencies: { label: "Dependencies", color: "var(--muted-faint)" },
  api: { label: "API", color: "var(--branch-cyan)" },
  ui: { label: "UI", color: "var(--branch-rose)" },
  docs: { label: "Docs", color: "var(--muted-faint)" },
  // The fallback bucket — application/library code that isn't any of the
  // more specific categories above (lib/, workers/, non-route app code).
  backend: { label: "Backend", color: "var(--branch-blue)" },
};

// Order matters: earlier entries win when a narrative's files span more than
// one category. Database and infra come first because seeing either one is
// the most actionable signal in a scanning pass — a migration or a
// Dockerfile change is worth flagging even if the same narrative also
// touched three ordinary backend files.
const CATEGORY_PATTERNS: Array<{ category: ChangeCategory; re: RegExp }> = [
  { category: "database", re: /(^|\/)prisma\/(migrations\/|schema\.prisma$)/ },
  {
    category: "infra",
    re: /(^|\/)(\.github\/workflows\/|Dockerfile|docker-compose\.ya?ml|\.dockerignore|next\.config\.(ts|js)|prisma\.config\.ts|fly\.toml|railway\.(json|toml)|vercel\.json)/,
  },
  { category: "tests", re: /\.(test|spec)\.(ts|tsx|js|jsx)$|(^|\/)__tests__\// },
  { category: "dependencies", re: /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb)$/ },
  { category: "api", re: /(^|\/)src\/app\/api\// },
  { category: "ui", re: /(^|\/)src\/(components\/|app\/.*\/(page|layout)\.tsx$)|\.css$/ },
  { category: "docs", re: /\.mdx?$|(^|\/)README/i },
];

function categorizeFile(filename: string): ChangeCategory {
  for (const { category, re } of CATEGORY_PATTERNS) {
    if (re.test(filename)) return category;
  }
  return "backend";
}

// database/infra are presence-priority, not majority-vote: one migration or
// one Dockerfile in a narrative is worth surfacing even if four ordinary
// backend files sat alongside it — the same reasoning risk-signals.ts uses
// for flagging a single risky file regardless of diff size. Everything else
// falls back to majority vote, where "which category touched the most
// files" is actually the more useful read.
const PRESENCE_PRIORITY: ChangeCategory[] = ["database", "infra"];

/** The category for a narrative's file list. See PRESENCE_PRIORITY above for why database/infra short-circuit the vote. */
export function categorizeFiles(files: string[]): ChangeCategory {
  if (files.length === 0) return "backend";

  const perFile = files.map(categorizeFile);

  for (const priority of PRESENCE_PRIORITY) {
    if (perFile.includes(priority)) return priority;
  }

  const counts = new Map<ChangeCategory, number>();
  for (const c of perFile) counts.set(c, (counts.get(c) ?? 0) + 1);

  const voteOrder = CATEGORY_PATTERNS.map((p) => p.category).filter((c) => !PRESENCE_PRIORITY.includes(c));
  let best: ChangeCategory = "backend";
  let bestCount = 0;
  for (const category of [...voteOrder, "backend" as const]) {
    const count = counts.get(category) ?? 0;
    if (count > bestCount) {
      best = category;
      bestCount = count;
    }
  }
  return best;
}
