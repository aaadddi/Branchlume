// Deterministic per-repo accent, cycling the same branch-hue palette the
// timeline chart uses, so each repo gets a stable little color chip
// wherever it shows up (sidebar rail, dashboard cards, ...).
const REPO_ICON_COLORS = [
  "var(--branch-blue)",
  "var(--branch-violet)",
  "var(--branch-green)",
  "var(--branch-rose)",
  "var(--branch-gold)",
  "var(--branch-cyan)",
  "var(--branch-teal)",
];

export function repoIconColor(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return REPO_ICON_COLORS[hash % REPO_ICON_COLORS.length];
}
