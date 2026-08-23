// Retrieval for "ask this repo" (AI-FEATURES.md features 4 + 13).
//
// SQL and keywords, not embeddings — deliberately, and per ROADMAP.md R4. The
// corpus here is structured, bounded and already indexed: commit messages, PR
// titles and descriptions, review bodies, file paths. A vector store would add
// an index to maintain, a model to pay for, and an opaque ranking, in exchange
// for fuzziness this data does not need. Revisit only if free-text search over
// diff bodies becomes the real bottleneck.
//
// Everything here is deterministic. The model that eventually reads these rows
// never searches for itself, exactly as in commit-why.ts: retrieval decides
// what is true, the model only decides how to say it.
import { prisma } from "./prisma.ts";

/**
 * Words carrying no retrieval signal. Deliberately short — an aggressive list
 * would strip domain terms, and the cost of a useless term is one extra ILIKE
 * against an indexed column.
 */
const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "but", "if", "of", "to", "in", "on", "for", "with", "at", "by", "from",
  "is", "are", "was", "were", "be", "been", "do", "does", "did", "we", "i", "you", "it", "this", "that",
  "these", "those", "what", "why", "how", "when", "where", "who", "which", "our", "us", "here", "there",
  "use", "used", "using", "add", "added", "change", "changed", "repo", "repository", "code",
  // Positional and filler words that survived the length filter and were being
  // searched for — "around" matched nothing useful and diluted the ranking.
  "around", "about", "into", "over", "some", "any", "all", "get", "got", "make", "made", "have", "has",
]);

/** Terms worth searching for, longest first — a specific term is a better filter than a short one. */
export function extractTerms(question: string, max = 6): string[] {
  const words = question
    .toLowerCase()
    .replace(/[^a-z0-9_./-]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
  return [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, max);
}

export type Evidence = {
  kind: "commit" | "pr" | "review" | "file";
  ref: string;
  title: string;
  detail?: string;
  at: string | null;
  /** Which query terms this row matched — shown to the reader so the retrieval is inspectable, not magic. */
  matched: string[];
};

export type Retrieval = {
  terms: string[];
  evidence: Evidence[];
  counts: { commits: number; prs: number; files: number };
};

const PER_KIND_LIMIT = 6;

/**
 * Finds rows matching any of the question's terms, ranked by how many terms
 * they match and then by recency.
 *
 * OR across terms rather than AND: a question phrased "why do we use Redis for
 * webhooks" should still find the Redis work even if no single row mentions
 * both. Rows matching more terms rank higher, which recovers most of what an
 * AND would have given without returning nothing when it over-constrains.
 */
export async function retrieve(repoId: string, question: string): Promise<Retrieval> {
  const terms = extractTerms(question);
  if (terms.length === 0) {
    return { terms, evidence: [], counts: { commits: 0, prs: 0, files: 0 } };
  }

  const anyTerm = <T extends string>(field: T) =>
    terms.map((t) => ({ [field]: { contains: t, mode: "insensitive" as const } }));

  const [commits, prs, files] = await Promise.all([
    prisma.event.findMany({
      where: {
        repoId,
        type: { in: ["commit", "merge"] },
        OR: [...anyTerm("messageSummary"), ...anyTerm("messageBody")],
      },
      orderBy: { timestamp: "desc" },
      take: PER_KIND_LIMIT * 3,
      select: { sha: true, messageSummary: true, messageBody: true, timestamp: true },
    }),
    prisma.pullRequest.findMany({
      where: { repoId, OR: [...anyTerm("title"), ...anyTerm("body")] },
      orderBy: { createdAt: "desc" },
      take: PER_KIND_LIMIT * 2,
      include: { reviews: { where: { OR: anyTerm("body") }, take: 2 } },
    }),
    prisma.commitFile.findMany({
      where: { repoId, OR: anyTerm("path") },
      select: { path: true },
      distinct: ["path"],
      take: PER_KIND_LIMIT,
    }),
  ]);

  /** How many of the question's terms appear in this text. The whole ranking function. */
  const score = (text: string) => terms.filter((t) => text.toLowerCase().includes(t));

  const evidence: Evidence[] = [];

  for (const c of commits) {
    if (!c.sha) continue;
    const matched = score(`${c.messageSummary ?? ""} ${c.messageBody ?? ""}`);
    evidence.push({
      kind: "commit",
      ref: c.sha,
      title: c.messageSummary ?? "(no message)",
      at: c.timestamp.toISOString(),
      matched,
    });
  }

  for (const pr of prs) {
    evidence.push({
      kind: "pr",
      ref: `#${pr.number}`,
      title: pr.title,
      // Capped hard: a PR template runs long and this is one row among many in
      // a prompt that already has a budget.
      detail: pr.body?.slice(0, 500) ?? undefined,
      at: (pr.mergedAt ?? pr.createdAt).toISOString(),
      matched: score(`${pr.title} ${pr.body ?? ""}`),
    });
    for (const review of pr.reviews) {
      if (!review.body) continue;
      evidence.push({
        kind: "review",
        ref: review.authorLogin ?? "reviewer",
        title: review.body.slice(0, 300),
        at: review.submittedAt?.toISOString() ?? null,
        matched: score(review.body),
      });
    }
  }

  for (const f of files) {
    evidence.push({ kind: "file", ref: f.path, title: f.path, at: null, matched: score(f.path) });
  }

  evidence.sort(
    (a, b) => b.matched.length - a.matched.length || (b.at ?? "").localeCompare(a.at ?? "")
  );

  return {
    terms,
    // Trimmed after ranking, not before: a strongly-matching file should be
    // able to outrank a weakly-matching commit rather than losing to it by
    // category.
    evidence: evidence.slice(0, 14),
    counts: {
      commits: commits.filter((c) => c.sha).length,
      prs: prs.length,
      files: files.length,
    },
  };
}
