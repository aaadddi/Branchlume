import { prisma } from "@/lib/prisma";
import { digestWindow, type DigestBody, type DigestPeriod, type RiskFlag } from "@/lib/digest";
import { categorizeFiles, type ChangeCategory } from "@/lib/change-category";
import { attributeCommitsToBranches } from "@/lib/merge-branch";

export type NarrativeMeta = {
  category: ChangeCategory;
  /**
   * The PR branch this narrative's commits merged from — only ever set on
   * the repo-wide digest (a branch digest is already scoped to one branch,
   * so labeling it again would be redundant). Null when the narrative's
   * commits were pushed directly, or squash-merged (which carries no branch
   * name anywhere, on GitHub or here — see lib/merge-branch.ts).
   */
  branch: string | null;
};

export type DigestCard = {
  repoId: string;
  owner: string;
  name: string;
  period: DigestPeriod;
  /** Set for a per-branch digest (see getBranchDigest); undefined for the repo-wide "while you were away" card. */
  branch?: string;
  status: "pending" | "ready" | "failed" | "empty";
  windowStart: Date;
  windowEnd: Date;
  commitCount: number;
  error: string | null;
  body: DigestBody | null;
  riskFlags: RiskFlag[];
  /** The Digest row's own id — null when nothing has been generated yet (no row exists). Needed to key a risk-flag review to the exact digest it was flagged on. */
  digestId: string | null;
  /** Rule names (RiskFlag.rule) the current user has already checked off on this exact digest. See RiskFlagReview in schema.prisma for why this resets on a new window but survives Regenerate. */
  reviewedRules: string[];
  /** The digest's own head commit, for building GitHub commit/blob links. Null only if generated before this field existed. */
  headSha: string | null;
  /** Parallel to body.narratives — [] when body is null. */
  narrativeMeta: NarrativeMeta[];
};

/**
 * Category is pure computation on narrative.files (lib/change-category.ts) —
 * no query needed. Branch attribution needs the full commit+merge timeline
 * for the digest's own repo and window (lib/merge-branch.ts's chronological
 * walk), pre-built by the caller into `shaToBranch` — one query per repo,
 * not per narrative.
 */
function buildNarrativeMeta(body: DigestBody | null, shaToBranch: Map<string, string>): NarrativeMeta[] {
  if (!body) return [];
  return body.narratives.map((n) => {
    const category = categorizeFiles(n.files);
    // A narrative can span more than one PR if the LLM grouped by theme
    // rather than by branch — nothing stops "Sync hardening" from pulling in
    // commits from two different fix/* branches that both touched the sync
    // worker. Majority vote among its own cited commits, not "first match":
    // first-match would silently pick whichever commit happened to be cited
    // first, regardless of how many others in the same narrative actually
    // belonged to a different branch.
    const counts = new Map<string, number>();
    for (const sha of n.commitShas) {
      const b = shaToBranch.get(sha);
      if (b) counts.set(b, (counts.get(b) ?? 0) + 1);
    }
    let branch: string | null = null;
    let best = 0;
    for (const [b, count] of counts) {
      if (count > best) {
        branch = b;
        best = count;
      }
    }
    return { category, branch };
  });
}

/**
 * Latest digest per AI-enabled repo the user has access to. Reads only —
 * generation happens in the worker, never in a page render (ROADMAP.md's
 * "no LLM call in a request path" rule).
 */
export async function getDigestsForUser(userId: string, period: DigestPeriod = "24h"): Promise<DigestCard[]> {
  const access = await prisma.repoAccess.findMany({
    where: { userId, repo: { aiEnabled: true, archivedAt: null } },
    select: { repo: { select: { id: true, owner: true, name: true } } },
  });
  if (access.length === 0) return [];

  const repoIds = access.map((a) => a.repo.id);
  const { windowStart, windowEnd } = digestWindow(period);

  const digests = await prisma.digest.findMany({
    // branch: "" — the repo-wide sentinel (see schema.prisma's Digest.branch
    // comment). Without this, a branch digest that happened to land on the
    // exact same windowStart/windowEnd would leak into this cross-repo card.
    where: { repoId: { in: repoIds }, branch: "", windowStart, windowEnd },
    include: { insight: { select: { body: true } } },
  });
  const byRepo = new Map(digests.map((d) => [d.repoId, d]));

  // One batched query for every repo with a ready digest, then grouped by
  // repoId below — the chronological walk that attributes commits to
  // branches has to run per-repo (a repo's commit sequence has no relation
  // to another's), but the query itself doesn't need to be per-repo.
  const readyRepoIds = digests.filter((d) => d.status === "ready").map((d) => d.repoId);
  const events =
    readyRepoIds.length > 0
      ? await prisma.event.findMany({
          where: { repoId: { in: readyRepoIds }, type: { in: ["commit", "merge"] }, timestamp: { gte: windowStart, lt: windowEnd } },
          select: { repoId: true, sha: true, type: true, timestamp: true, messageSummary: true },
        })
      : [];
  const eventsByRepo = new Map<string, typeof events>();
  for (const e of events) {
    const arr = eventsByRepo.get(e.repoId);
    if (arr) arr.push(e);
    else eventsByRepo.set(e.repoId, [e]);
  }

  // This user's own checked-off flags, batched across every digest on the
  // page rather than queried per repo. Keyed by digestId — a Digest row's id
  // is stable across a Regenerate (same window = same upserted row), so a
  // checkmark survives that; a genuinely new window is a new row, so it
  // starts fresh, which is the point (see RiskFlagReview in schema.prisma).
  const digestIds = digests.map((d) => d.id);
  const reviews =
    digestIds.length > 0
      ? await prisma.riskFlagReview.findMany({
          where: { userId, digestId: { in: digestIds } },
          select: { digestId: true, rule: true },
        })
      : [];
  const reviewedByDigest = new Map<string, Set<string>>();
  for (const r of reviews) {
    const set = reviewedByDigest.get(r.digestId);
    if (set) set.add(r.rule);
    else reviewedByDigest.set(r.digestId, new Set([r.rule]));
  }

  return access.map(({ repo }) => {
    const d = byRepo.get(repo.id);
    const body = (d?.insight?.body as DigestBody | undefined) ?? null;
    const shaToBranch = attributeCommitsToBranches(eventsByRepo.get(repo.id) ?? []);
    return {
      repoId: repo.id,
      owner: repo.owner,
      name: repo.name,
      period,
      // No row yet means nobody has asked for this window — surfaced as
      // "pending" so the card reads as "not generated yet", with the
      // Generate button as the call to action.
      status: d?.status ?? "pending",
      windowStart,
      windowEnd,
      commitCount: d?.commitCount ?? 0,
      error: d?.error ?? null,
      body,
      riskFlags: (d?.riskFlags as RiskFlag[] | undefined) ?? [],
      digestId: d?.id ?? null,
      reviewedRules: d ? [...(reviewedByDigest.get(d.id) ?? [])] : [],
      headSha: d?.headSha ?? null,
      narrativeMeta: buildNarrativeMeta(body, shaToBranch),
    };
  });
}

export type DigestableBranch = {
  name: string;
  isOpen: boolean;
  /** Whether a digest already exists for this branch's current head. */
  hasDigest: boolean;
};

/**
 * Branches this repo can offer in the picker: only ones with a materialized
 * base/head range (lib/branches.ts's upsertBranches — a branch with no PR
 * ever attached has no diverge/rejoin shape and, more to the point here, no
 * range to diff at all). Open branches first — those are the ones someone is
 * actually mid-way through and might want a "what's in this so far" read on.
 */
export async function getDigestableBranches(repoId: string): Promise<DigestableBranch[]> {
  const [branches, digestedNames] = await Promise.all([
    prisma.branch.findMany({
      where: { repoId, baseSha: { not: null }, headSha: { not: null } },
      orderBy: [{ mergedAt: { sort: "asc", nulls: "first" } }, { significanceScore: "desc" }],
      select: { name: true, mergedAt: true },
    }),
    // Cheap existence check, not a join to a specific head — a stale digest
    // (from before the branch's last push) still counts as "has one," the
    // picker isn't the place to litigate freshness. Regenerate handles that.
    prisma.digest.findMany({
      where: { repoId, branch: { not: "" }, status: "ready" },
      select: { branch: true },
      distinct: ["branch"],
    }),
  ]);
  const digested = new Set(digestedNames.map((d) => d.branch));
  return branches.map((b) => ({ name: b.name, isOpen: b.mergedAt === null, hasDigest: digested.has(b.name) }));
}

/** The most recent digest for one branch, regardless of window — a branch digest has no "current period" the way the repo-wide one does. */
export async function getBranchDigest(repoId: string, branchName: string): Promise<DigestCard | null> {
  const [repo, branch] = await Promise.all([
    prisma.repo.findUnique({ where: { id: repoId }, select: { owner: true, name: true } }),
    prisma.branch.findUnique({ where: { repoId_name: { repoId, name: branchName } } }),
  ]);
  if (!repo || !branch) return null;

  const d = await prisma.digest.findFirst({
    where: { repoId, branch: branchName },
    orderBy: { createdAt: "desc" },
    include: { insight: { select: { body: true } } },
  });
  const body = (d?.insight?.body as DigestBody | undefined) ?? null;

  return {
    repoId,
    owner: repo.owner,
    name: repo.name,
    period: "24h", // unused for branch cards — DigestWidget only reads it for the repo-wide label
    branch: branchName,
    status: d?.status ?? "pending",
    windowStart: d?.windowStart ?? branch.createdAt,
    windowEnd: d?.windowEnd ?? new Date(),
    commitCount: d?.commitCount ?? 0,
    error: d?.error ?? null,
    body,
    riskFlags: (d?.riskFlags as RiskFlag[] | undefined) ?? [],
    digestId: d?.id ?? null,
    // Not wired for branch digests — RiskWidget (the only reader of this
    // field) only ever renders the repo-wide cards from getDigestsForUser.
    reviewedRules: [],
    headSha: d?.headSha ?? branch.headSha,
    // No branch attribution here — the whole card is already scoped to this
    // one branch (see NarrativeMeta.branch's doc comment), so an empty map
    // just means every narrative's branch comes back null, correctly.
    narrativeMeta: buildNarrativeMeta(body, new Map()),
  };
}

/**
 * Marks (or unmarks) one risk-flag rule reviewed by one user on one digest.
 * Scoped to RepoAccess rather than the broader userCanReadRepo (which also
 * allows read-only access to any public repo) — reviewing is an action tied
 * to *your* synced repos specifically, the same set getDigestsForUser itself
 * scopes to, not "can view this repo's page at all."
 */
export async function setRiskFlagReviewed(userId: string, digestId: string, rule: string, reviewed: boolean): Promise<void> {
  const digest = await prisma.digest.findUnique({ where: { id: digestId }, select: { repoId: true } });
  if (!digest) return;
  const access = await prisma.repoAccess.findUnique({ where: { userId_repoId: { userId, repoId: digest.repoId } } });
  if (!access) return;

  if (reviewed) {
    await prisma.riskFlagReview.upsert({
      where: { userId_digestId_rule: { userId, digestId, rule } },
      create: { userId, digestId, rule },
      update: {},
    });
  } else {
    await prisma.riskFlagReview.deleteMany({ where: { userId, digestId, rule } });
  }
}
