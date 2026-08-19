// Extracts the source branch name from a GitHub merge-commit headline —
// "Merge pull request #12 from aaadddi/r0/deploy-infrastructure" -> the
// part after the owner slash. GitHub's default (non-squash) merge format,
// which is what this repo uses (confirmed against real commit history).
//
// Deliberately does NOT try to handle squash-merge commit messages
// ("Some PR title (#12)") — those carry no branch name at all, on GitHub or
// anywhere else, so there is nothing honest to extract. A narrative built
// from squash-merged commits just has no branch label, which is correct.
const MERGE_COMMIT_PATTERN = /^Merge pull request #\d+ from [^/]+\/(.+)$/;

export function extractMergedBranchName(messageSummary: string | null | undefined): string | null {
  if (!messageSummary) return null;
  const match = messageSummary.match(MERGE_COMMIT_PATTERN);
  return match ? match[1] : null;
}

/**
 * Attributes each commit sha to the branch that eventually merged it, purely
 * from event ordering — no LLM involved. Prompting the model to cite a
 * merge commit's sha alongside the "real" commits in its narrative (so this
 * lookup would have something to key off) was tried and verified not to
 * work reliably: even with an explicit instruction, it cited zero merge
 * SHAs across a real run. This sidesteps that entirely.
 *
 * Walks events oldest-first: every "commit" since the previous "merge" (or
 * the start of the list) belongs to whichever merge closes that run — the
 * shape a sequential, one-PR-at-a-time workflow actually produces on the
 * default branch. Commits after the last merge in the list are still
 * unmerged as of that point and are left unattributed, not guessed at.
 */
export function attributeCommitsToBranches(
  events: Array<{ sha: string | null; type: string; timestamp: Date; messageSummary: string | null }>
): Map<string, string> {
  const sorted = [...events].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  const map = new Map<string, string>();
  let pending: string[] = [];

  for (const e of sorted) {
    if (e.type === "merge") {
      const branch = extractMergedBranchName(e.messageSummary);
      if (branch) for (const sha of pending) map.set(sha, branch);
      pending = [];
    } else if (e.type === "commit" && e.sha) {
      pending.push(e.sha);
    }
  }

  return map;
}
