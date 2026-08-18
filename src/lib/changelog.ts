export type ChangelogEntry = {
  number: number | null;
  title: string;
  authorLogin: string | null;
  timestamp: Date;
  additions: number | null;
  deletions: number | null;
};

export type ChangelogGroup = { label: string; date: Date | null; entries: ChangelogEntry[] };

/**
 * Buckets merged-PR entries (sorted newest-first) into windows between
 * release tags (also newest-first, by `timestamp`). Anything merged after
 * the newest tag becomes "Unreleased". Both inputs must already be sorted
 * descending by timestamp — this walks them once, it doesn't sort.
 */
export function groupByRelease(
  entries: ChangelogEntry[],
  tags: { timestamp: Date; messageSummary: string | null }[]
): ChangelogGroup[] {
  const groups: ChangelogGroup[] = [];
  let cursor = 0;
  function takeWhile(pred: (e: ChangelogEntry) => boolean): ChangelogEntry[] {
    const out: ChangelogEntry[] = [];
    while (cursor < entries.length && pred(entries[cursor])) {
      out.push(entries[cursor]);
      cursor++;
    }
    return out;
  }

  if (tags.length === 0) {
    if (entries.length > 0) groups.push({ label: "All changes", date: null, entries });
    return groups;
  }

  const unreleased = takeWhile((e) => e.timestamp.getTime() > tags[0].timestamp.getTime());
  if (unreleased.length > 0) groups.push({ label: "Unreleased", date: null, entries: unreleased });

  for (let i = 0; i < tags.length; i++) {
    const bound = tags[i + 1]?.timestamp.getTime() ?? -Infinity;
    const tagEntries = takeWhile((e) => e.timestamp.getTime() > bound);
    groups.push({ label: tags[i].messageSummary ?? "release", date: tags[i].timestamp, entries: tagEntries });
  }
  return groups;
}
