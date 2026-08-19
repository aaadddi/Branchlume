// Diff ingestion — the backbone of every AI feature (ROADMAP.md R1). Nothing
// in the sync pipeline stores code: Event rows carry commit *messages* only,
// so this is where actual changed lines enter the system.
//
// Cached in Redis forever, keyed by the exact commit range. A merged diff is
// immutable, so a re-run, a retry, or a second window covering the same
// commits all cost zero GitHub calls — the same cache-aside reasoning as
// api/repos/[id]/branch-commits.
import type { Octokit } from "octokit";
import { redis } from "./redis.ts";

export type ChangedFile = {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  /** Unified diff hunk. Null when skipped or truncated — see SKIP_ reasons below. */
  patch: string | null;
  /** Set when `patch` is null, so the prompt can say "5 files omitted" rather than silently under-reporting. */
  omitted?: "generated" | "binary" | "too-large";
};

export type RangeDiff = {
  files: ChangedFile[];
  totalAdditions: number;
  totalDeletions: number;
  /** True when the byte budget ran out — the model is told so it doesn't over-claim completeness. */
  truncated: boolean;
  /**
   * Commit list from the same compare response, oldest-first (GitHub's own
   * order). Populated alongside `files` at zero extra request cost — the
   * compare API returns both in one call. Only the digest's branch-summary
   * path reads this; the time-windowed path already has its own commit list
   * from synced Event rows and would otherwise just duplicate it.
   */
  commits: Array<{ sha: string; message: string; authorLogin: string | null; timestamp: Date }>;
};

// Never worth sending to a model: enormous, generated, and semantically
// empty. A 6,000-line lockfile diff says "dependencies changed" — which the
// file name already said, for a fraction of a percent of the tokens.
const GENERATED_PATTERNS = [
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|Cargo\.lock|poetry\.lock|go\.sum|composer\.lock)$/,
  /(^|\/)(dist|build|out|vendor|node_modules|\.next|coverage|__generated__|generated)\//,
  /\.(min\.(js|css)|map|snap)$/,
  /(^|\/)src\/generated\//,
];

const BINARY_EXTENSIONS =
  /\.(png|jpe?g|gif|webp|avif|ico|svg|pdf|zip|gz|tar|woff2?|ttf|eot|mp4|mov|mp3|wav|jar|so|dylib|dll|exe|wasm|node)$/i;

/** Per-file cap. Above this a single vendored-but-unmatched file could eat the whole budget alone. */
const MAX_PATCH_BYTES = 12_000;
/** Whole-range cap. Gemini's context window is far larger, but cost scales with tokens, not with what fits. */
const MAX_TOTAL_PATCH_BYTES = 400_000;

function classify(filename: string): ChangedFile["omitted"] | null {
  if (GENERATED_PATTERNS.some((re) => re.test(filename))) return "generated";
  if (BINARY_EXTENSIONS.test(filename)) return "binary";
  return null;
}

/**
 * Applies the skip rules and byte budget in one pass. Files are processed in
 * the order GitHub returns them; once the budget is gone the rest keep their
 * metadata (name, +/-) but lose their patch, so the model still sees the full
 * shape of the change even when it can't read every line.
 */
export function filterFiles(
  raw: Array<{ filename: string; status?: string; additions?: number; deletions?: number; patch?: string }>
): RangeDiff {
  const files: ChangedFile[] = [];
  let budget = MAX_TOTAL_PATCH_BYTES;
  let truncated = false;
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const f of raw) {
    const additions = f.additions ?? 0;
    const deletions = f.deletions ?? 0;
    totalAdditions += additions;
    totalDeletions += deletions;

    const base = { filename: f.filename, status: f.status ?? "modified", additions, deletions };

    const skip = classify(f.filename);
    if (skip) {
      files.push({ ...base, patch: null, omitted: skip });
      continue;
    }
    // GitHub omits `patch` itself for files it considers too large or binary.
    if (!f.patch) {
      files.push({ ...base, patch: null, omitted: "too-large" });
      continue;
    }
    if (f.patch.length > MAX_PATCH_BYTES || f.patch.length > budget) {
      files.push({ ...base, patch: null, omitted: "too-large" });
      truncated = true;
      continue;
    }
    budget -= f.patch.length;
    files.push({ ...base, patch: f.patch });
  }

  return { files, totalAdditions, totalDeletions, truncated, commits: [] };
}

const cacheKey = (owner: string, name: string, base: string, head: string) =>
  `diff:${owner}/${name}:${base}...${head}`;

/**
 * The push-based path: every change between two commits, regardless of whether
 * a PR exists. This is the one that matters for agents — an overnight run
 * often pushes straight to a branch, so a PR-only ingestion would miss it
 * entirely (ROADMAP.md R1).
 *
 * GitHub's compare API caps at 300 files per response; beyond that the diff is
 * reported as truncated rather than paginated, which is the honest signal to
 * pass through to the model.
 */
export async function fetchRangeDiff(
  octokit: Octokit,
  owner: string,
  name: string,
  baseSha: string,
  headSha: string
): Promise<RangeDiff> {
  const key = cacheKey(owner, name, baseSha, headSha);
  const cached = await redis.get(key);
  if (cached) return reviveDiff(JSON.parse(cached) as RangeDiff);

  const res = await octokit.request("GET /repos/{owner}/{repo}/compare/{basehead}", {
    owner,
    repo: name,
    basehead: `${baseSha}...${headSha}`,
  });

  const data = res.data as {
    files?: Array<{ filename: string; status?: string; additions?: number; deletions?: number; patch?: string }>;
    commits?: Array<{
      sha: string;
      commit: { message: string; author: { date: string } | null };
      author: { login: string } | null;
    }>;
  };
  const diff = filterFiles(data.files ?? []);
  diff.commits = (data.commits ?? []).map((c) => ({
    sha: c.sha,
    // First line only — mirrors messageSummary's headline-only convention elsewhere (Event.messageSummary).
    message: c.commit.message.split("\n")[0],
    authorLogin: c.author?.login ?? null,
    timestamp: new Date(c.commit.author?.date ?? Date.now()),
  }));

  // No TTL: a fixed sha...sha range can never produce a different answer.
  await redis.set(key, JSON.stringify(diff));
  return diff;
}

/** Redis round-trips Dates as strings — cached reads need this to match a fresh fetch's shape. */
function reviveDiff(raw: RangeDiff): RangeDiff {
  // raw.commits can be absent on a cache entry written before this field
  // existed (this cache has no TTL — "cached forever" means exactly that,
  // including across a deploy that adds a field). Default to [] rather than
  // crash; the affected commit list is empty until this range is fetched
  // fresh, which self-heals on the file-level cache key's next natural miss.
  return { ...raw, commits: (raw.commits ?? []).map((c) => ({ ...c, timestamp: new Date(c.timestamp) })) };
}

/**
 * Renders a diff for a prompt. Omitted files are still listed — the model
 * needs to know a migration changed even when the patch was skipped, and an
 * explicit "omitted" marker is what stops it inferring the change didn't
 * happen.
 */
export function renderDiffForPrompt(diff: RangeDiff): string {
  const lines: string[] = [];
  for (const f of diff.files) {
    lines.push(`--- ${f.filename} (${f.status}, +${f.additions} -${f.deletions})`);
    if (f.patch) lines.push(f.patch);
    else lines.push(`[patch omitted: ${f.omitted}]`);
    lines.push("");
  }
  if (diff.truncated) {
    lines.push("[NOTE: some patches were omitted to stay within size limits — file list above is complete, patch content is not]");
  }
  return lines.join("\n");
}
