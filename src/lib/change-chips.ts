/**
 * Per-commit file-change classification — Branchlume_Commit_Change_Chip_Taxonomy.
 *
 * Deliberately separate from the ingestion/UI layers that consume it (the
 * taxonomy doc's own §18): a commit is classified by calling classifyFile per
 * changed file, then aggregateChips to roll that up into the badges a commit
 * row shows. Nothing here talks to GitHub, Prisma, or React — callers own
 * fetching the file list and rendering the result.
 *
 * This is a different, larger vocabulary than change-category.ts's 8 buckets
 * (database/infra/tests/dependencies/api/ui/docs/backend) — that module
 * categorizes a whole digest *narrative* for a different consumer (the AI
 * digest widget) and stays as-is. The two aren't merged: same spirit
 * (ordered, filename-before-extension rules), different vocabularies for
 * different jobs.
 */

export type ChangeChip =
  | "ui"
  | "api"
  | "backend"
  | "database"
  | "auth"
  | "infra"
  | "ci_cd"
  | "tests"
  | "dependencies"
  | "security"
  | "docs"
  | "config"
  | "data"
  | "ml_ai"
  | "mobile"
  | "desktop"
  | "cli"
  | "build"
  | "generated"
  | "assets"
  | "localization"
  | "license"
  | "other";

export const CHIP_LABEL: Record<ChangeChip, string> = {
  ui: "UI",
  api: "API",
  backend: "Backend",
  database: "Database",
  auth: "Auth",
  infra: "Infra",
  ci_cd: "CI/CD",
  tests: "Tests",
  dependencies: "Dependencies",
  security: "Security",
  docs: "Docs",
  config: "Config",
  data: "Data",
  ml_ai: "ML/AI",
  mobile: "Mobile",
  desktop: "Desktop",
  cli: "CLI",
  build: "Build",
  generated: "Generated",
  assets: "Assets",
  localization: "Localization",
  license: "License",
  other: "Other",
};

type Rule = { chip: ChangeChip; test: (path: string, base: string) => boolean };

/** The path contains this directory anywhere in it. */
const dir = (...names: string[]) => (p: string) => names.some((n) => p === n || p.startsWith(`${n}/`) || p.includes(`/${n}/`));

/** Filename (not path) matches one of these, exactly. */
const name = (...names: string[]) => (_p: string, base: string) => names.includes(base);

/** The full path (relative to repo root) matches one of these, exactly. */
const pathExact = (...paths: string[]) => (p: string) => paths.includes(p);

/** Extension match, case-insensitive. */
const ext = (...exts: string[]) => (_p: string, base: string) => {
  const lower = base.toLowerCase();
  return exts.some((e) => lower.endsWith(e.toLowerCase()));
};

/** Filename ends with a fixed suffix before the extension, e.g. "*.test.ts". */
const suffix = (...suffixes: string[]) => (_p: string, base: string) => {
  const lower = base.toLowerCase();
  return suffixes.some((s) => lower.endsWith(s.toLowerCase()));
};


/**
 * Ordered by taxonomy §16 precedence: generated/vendor output first (so it
 * can never be reclassified into something that looks like real work),
 * exact filenames next, then path/directory rules, then test-naming rules,
 * then API/Database/CI-CD specificity, then generic language/extension
 * rules last. First match wins — classifyFile stops at the first rule whose
 * test passes.
 */
const RULES: Rule[] = [
  // --- 1. Generated / vendor output (excluded from real classification first)
  { chip: "generated", test: dir("dist", "build", "out", "target", "coverage", ".next", ".nuxt", ".svelte-kit", "vendor", "third_party") },
  { chip: "generated", test: (p) => /^bazel-/.test(p.split("/")[0] ?? "") },

  // --- 2. License (exact filenames)
  { chip: "license", test: name("LICENSE", "COPYING", "NOTICE", "COPYRIGHT") },
  { chip: "license", test: (p, base) => /^LICENSE\./.test(base) },

  // --- 3. Dependencies (exact filenames — package manifests/lockfiles)
  {
    chip: "dependencies",
    test: name(
      "package.json",
      "package-lock.json",
      "npm-shrinkwrap.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      "bun.lock",
      "bun.lockb",
      "requirements.txt",
      "requirements-dev.txt",
      "pyproject.toml",
      "poetry.lock",
      "Pipfile",
      "Pipfile.lock",
      "uv.lock",
      "go.mod",
      "go.sum",
      "Cargo.toml",
      "Cargo.lock",
      "Gemfile",
      "Gemfile.lock",
      "composer.json",
      "composer.lock",
      "mix.exs",
      "mix.lock",
      "pom.xml",
      "build.gradle",
      "build.gradle.kts",
      "gradle.properties",
      "gradle.lockfile",
      "Package.swift",
      "Package.resolved",
      "pubspec.yaml",
      "pubspec.lock",
      "packages.config",
      "Directory.Packages.props",
      "vcpkg.json"
    ),
  },
  { chip: "dependencies", test: ext(".csproj", ".fsproj") },
  { chip: "dependencies", test: (p, base) => /^conanfile\./.test(base) },
  { chip: "dependencies", test: pathExact(".github/dependabot.yml") },

  // --- 4. CI/CD (exact filenames + directories — beats generic Infra)
  { chip: "ci_cd", test: dir(".github/workflows", ".github/actions", ".gitlab", ".circleci", ".buildkite", ".woodpecker", ".semaphore", "jenkins") },
  {
    chip: "ci_cd",
    test: name(
      "Jenkinsfile",
      ".gitlab-ci.yml",
      "bitbucket-pipelines.yml",
      "azure-pipelines.yml",
      ".drone.yml",
      ".travis.yml",
      "semaphore.yml"
    ),
  },
  { chip: "ci_cd", test: dir(".azure-pipelines", "buildkite") },

  // --- 5. Database (exact filenames/paths — beats generic Backend)
  { chip: "database", test: pathExact("prisma/schema.prisma") },
  { chip: "database", test: dir("prisma/migrations", "drizzle", "migrations", "db/migrations", "database/migrations") },
  { chip: "database", test: ext(".sql", ".psql", ".pgsql") },

  // --- 6. Auth
  { chip: "auth", test: dir("auth", "authentication", "authorization") },

  // --- 7. Security (exact filenames/paths — narrower than generic config)
  { chip: "security", test: dir(".semgrep", "codeql", "security", "policies/security") },
  {
    chip: "security",
    test: name("semgrep.yml", "semgrep.yaml", "codeql-config.yml", "codeql-config.yaml", ".snyk", "snyk.yml", "snyk.yaml", ".gitleaks.toml", "gitleaks.yml", "gitleaks.yaml", ".trivyignore", "trivy.yaml"),
  },

  // --- 8. Infrastructure (exact filenames + extensions — beats generic Config)
  { chip: "infra", test: (p, base) => base === "Dockerfile" || base.startsWith("Dockerfile.") || ext(".dockerfile")(p, base) },
  { chip: "infra", test: dir("docker", "k8s", "kubernetes", "manifests", "charts", "helm", "terraform", "pulumi", "aws-cdk") },
  { chip: "infra", test: name("docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml") },
  { chip: "infra", test: ext(".tf", ".tfvars", ".tf.json", ".hcl", ".nomad", ".bicep", ".pkr.hcl") },
  { chip: "infra", test: (p, base) => /^arm-template.*\.json$/.test(base) },
  { chip: "infra", test: (p, base) => /^Pulumi\..*\.(yaml|json)$/.test(base) },
  { chip: "infra", test: name("cdk.json", "cdktf.json", "serverless.yml", "serverless.yaml", "sam.yaml", "sam-template.yaml", "cloudbuild.yaml", "Vagrantfile") },
  { chip: "infra", test: name("nginx.conf", "haproxy.cfg", "caddyfile", "Caddyfile") },
  { chip: "infra", test: dir("nginx", "traefik") },
  { chip: "infra", test: (p, base) => (base === "app.yaml" || base === "app.json") },

  // --- 9. API (paths + schema formats — beats generic Backend)
  { chip: "api", test: dir("api", "routes", "controllers", "handlers", "endpoints", "graphql") },
  { chip: "api", test: ext(".graphql", ".graphqls", ".gql", ".proto", ".wsdl", ".xsd") },
  { chip: "api", test: (p, base) => /^(openapi|swagger)\./.test(base) },

  // --- 10. Tests (naming + directories — beats generic language rules)
  { chip: "tests", test: suffix(".test.ts", ".test.tsx", ".test.js", ".test.jsx", ".test.py", ".test.go", ".test.rb", ".spec.ts", ".spec.tsx", ".spec.js", ".spec.jsx", ".spec.rb") },
  { chip: "tests", test: (p, base) => /_test\.(go|py)$/.test(base) || /^test_.*\.py$/.test(base) || /_spec\.rb$/.test(base) },
  { chip: "tests", test: dir("__tests__", "tests", "test", "spec", "e2e", "integration", "__snapshots__", "snapshots") },
  { chip: "tests", test: name("playwright.config.ts", "playwright.config.js", "cypress.config.ts", "cypress.config.js", "vitest.config.ts", "vitest.config.js", "jest.config.ts", "jest.config.js") },
  { chip: "tests", test: dir("fixtures") },

  // --- 11. Build systems (not CI/CD)
  { chip: "build", test: name("Makefile", "GNUmakefile", "justfile", "Taskfile.yml", "Taskfile.yaml", "CMakeLists.txt", "meson.build", "meson_options.txt", "BUILD", "BUILD.bazel", "WORKSPACE", "MODULE.bazel", "turbo.json", "nx.json", "lerna.json") },
  { chip: "build", test: ext(".cmake", ".ninja") },
  {
    chip: "build",
    test: (p, base) =>
      /^webpack\.config\./.test(base) ||
      /^vite\.config\./.test(base) ||
      /^rollup\.config\./.test(base) ||
      /^esbuild\.config\./.test(base) ||
      /^tsup\.config\./.test(base),
  },

  // --- 12. Localization
  { chip: "localization", test: dir("locales", "i18n", "l10n") },
  { chip: "localization", test: ext(".po", ".pot", ".mo", ".arb", ".strings", ".stringsdict", ".resx", ".xliff", ".xlf") },

  // --- 13. Docs (path/name rules take precedence over generic .md)
  { chip: "docs", test: dir("docs", "documentation", "adr") },
  { chip: "docs", test: (p, base) => /^(README|CHANGELOG|CONTRIBUTING|CODE_OF_CONDUCT)/.test(base) || base === "SECURITY.md" },
  { chip: "docs", test: ext(".md", ".mdx", ".rst", ".adoc", ".asciidoc") },

  // --- 14. Data / ML-AI
  { chip: "ml_ai", test: ext(".ipynb") },
  { chip: "ml_ai", test: dir("notebooks", "models", "model", "training", "inference", "evals", "prompts", "agents") },
  { chip: "ml_ai", test: ext(".safetensors", ".gguf", ".ggml", ".onnx", ".pt", ".pth", ".ckpt") },
  { chip: "data", test: ext(".csv", ".tsv", ".parquet", ".feather", ".arrow", ".avro", ".ndjson", ".h5", ".hdf5", ".npz", ".npy") },

  // --- 15. Assets
  { chip: "assets", test: ext(".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".ico", ".bmp", ".tif", ".tiff", ".psd", ".ai") },
  { chip: "assets", test: ext(".woff", ".woff2", ".ttf", ".otf", ".eot") },
  { chip: "assets", test: ext(".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac", ".mp4", ".mov", ".webm", ".avi", ".mkv") },

  // --- 16. UI (framework/component/template/style files — beats generic language)
  { chip: "ui", test: ext(".tsx", ".jsx", ".vue", ".svelte", ".astro", ".component.html", ".razor", ".cshtml") },
  { chip: "ui", test: ext(".html", ".htm", ".xhtml", ".pug", ".jade", ".hbs", ".handlebars", ".mustache", ".njk", ".ejs", ".liquid", ".twig", ".erb") },
  { chip: "ui", test: ext(".css", ".scss", ".sass", ".less", ".styl", ".stylus", ".pcss", ".postcss") },
  { chip: "ui", test: ext(".qml", ".ui", ".xaml", ".axaml") },

];

// Mobile (native Android/iOS UI) and Desktop have no crisp, generic
// filename/extension rule in the taxonomy — both are framework- and
// repository-context-dependent (Jetpack Compose vs. plain Kotlin backend
// code; Electron config vs. any other file). Left as real chips in the
// vocabulary (§19) for a repository-aware fallback to layer in later,
// rather than guessed at with rules likely to misfire.

// Mobile/Desktop/CLI/generic-language rules are string-keyed on extension
// with no path override in the taxonomy's base table (framework tables layer
// path-based overrides on top) — kept as a flat lookup rather than more Rule
// entries, since there's no ordering ambiguity among them.
const EXTENSION_CHIP: Record<string, ChangeChip> = {
  // Shell/CLI
  ".sh": "cli",
  ".bash": "cli",
  ".zsh": "cli",
  ".fish": "cli",
  ".ksh": "cli",
  ".csh": "cli",
  ".ps1": "cli",
  ".psm1": "cli",
  ".bat": "cli",
  ".cmd": "cli",
  // Backend (generic application languages — §4)
  ".ts": "backend",
  ".js": "backend",
  ".mjs": "backend",
  ".cjs": "backend",
  ".mts": "backend",
  ".cts": "backend",
  ".coffee": "backend",
  ".litcoffee": "backend",
  ".py": "backend",
  ".pyw": "backend",
  ".pyi": "backend",
  ".go": "backend",
  ".rs": "backend",
  ".java": "backend",
  ".kt": "backend",
  ".kts": "backend",
  ".scala": "backend",
  ".sc": "backend",
  ".groovy": "backend",
  ".gvy": "backend",
  ".clj": "backend",
  ".cljs": "backend",
  ".cljc": "backend",
  ".edn": "backend",
  ".c": "backend",
  ".h": "backend",
  ".cc": "backend",
  ".cpp": "backend",
  ".cxx": "backend",
  ".hpp": "backend",
  ".hh": "backend",
  ".hxx": "backend",
  ".m": "backend",
  ".mm": "backend",
  ".cs": "backend",
  ".fs": "backend",
  ".fsx": "backend",
  ".vb": "backend",
  ".php": "backend",
  ".phtml": "backend",
  ".phps": "backend",
  ".rb": "backend",
  ".rake": "backend",
  ".gemspec": "backend",
  ".ex": "backend",
  ".exs": "backend",
  ".erl": "backend",
  ".hrl": "backend",
  ".escript": "backend",
  ".hs": "backend",
  ".lhs": "backend",
  ".elm": "backend",
  ".dart": "backend",
  ".lua": "backend",
  ".luau": "backend",
  ".r": "backend",
  ".jl": "backend",
  ".swift": "backend",
  ".zig": "backend",
  ".nim": "backend",
  ".nims": "backend",
  ".v": "backend",
  ".vsh": "backend",
  ".d": "backend",
  ".di": "backend",
  ".cr": "backend",
  ".sol": "backend",
  ".move": "backend",
  ".cob": "backend",
  ".cbl": "backend",
  ".cpy": "backend",
  ".for": "backend",
  ".f": "backend",
  ".f90": "backend",
  ".f95": "backend",
  ".f03": "backend",
  ".f08": "backend",
  ".f18": "backend",
  ".pas": "backend",
  ".pp": "backend",
  ".inc": "backend",
  ".asm": "backend",
  ".s": "backend",
  ".pl": "backend",
  ".pm": "backend",
  ".t": "backend",
  // Config (generic — most specific rules above already intercepted the
  // filenames that mean something more specific)
  ".ini": "config",
  ".conf": "config",
  ".config": "config",
  ".properties": "config",
  ".toml": "config",
  ".yaml": "config",
  ".yml": "config",
  ".json": "config",
};

/** Precedence rule 10: exactly one primary chip per file. Rule order below encodes §16's precedence. */
export function classifyFile(filePath: string): ChangeChip {
  const p = filePath.replace(/^\/+/, "");
  const base = p.split("/").pop() ?? p;

  if (base === ".env" || base.startsWith(".env.")) return "config";

  for (const rule of RULES) {
    if (rule.test(p, base)) return rule.chip;
  }

  const dotIndex = base.lastIndexOf(".");
  if (dotIndex > 0) {
    const extension = base.slice(dotIndex).toLowerCase();
    const chip = EXTENSION_CHIP[extension];
    if (chip) return chip;
  }

  return "other";
}

export type FileChange = { filename: string; additions: number; deletions: number };
export type ChipTotal = { chip: ChangeChip; label: string; changedLines: number };

/**
 * §17 commit-level aggregation: classify every changed file, sum additions +
 * deletions per chip (changed lines, not file count, is the signal), sorted
 * biggest-impact first. Only chips actually present in this file list are
 * returned — a commit that touched nothing infra-related shows no Infra chip.
 */
export function aggregateChips(files: FileChange[]): ChipTotal[] {
  const totals = new Map<ChangeChip, number>();
  for (const f of files) {
    const chip = classifyFile(f.filename);
    totals.set(chip, (totals.get(chip) ?? 0) + f.additions + f.deletions);
  }
  return [...totals.entries()]
    .map(([chip, changedLines]) => ({ chip, label: CHIP_LABEL[chip], changedLines }))
    .sort((a, b) => b.changedLines - a.changedLines);
}
