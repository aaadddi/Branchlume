"use client";

import type { TimelineBranch } from "@/lib/timeline-rows";

/**
 * Seven slots to match BRANCH_PALETTE_SIZE in branches.ts — the sync stores a
 * stable colorIndex per branch name, and these are the tokens it resolves
 * against. Tokens rather than hexes so both themes are handled by globals.css
 * instead of a second palette maintained here.
 */
const BRANCH_COLORS = [
  "var(--branch-blue)",
  "var(--branch-violet)",
  "var(--branch-green)",
  "var(--branch-rose)",
  "var(--branch-gold)",
  "var(--branch-cyan)",
  "var(--branch-teal)",
];

export const branchColor = (colorIndex: number) => BRANCH_COLORS[colorIndex % BRANCH_COLORS.length];

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "")).toUpperCase();
}

function BranchIcon({ color }: { color: string }) {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" stroke={color} strokeWidth="1.6" aria-hidden>
      <circle cx="4" cy="3" r="1.6" />
      <circle cx="4" cy="13" r="1.6" />
      <circle cx="12" cy="6" r="1.6" />
      <path d="M4 4.6v6.8M5.6 3H9a3 3 0 0 1 3 3v0" strokeLinecap="round" />
    </svg>
  );
}

const STAT_ICONS = {
  commits: (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <circle cx="8" cy="8" r="2.6" />
      <path d="M8 1.5v3.9M8 10.6v3.9" strokeLinecap="round" />
    </svg>
  ),
  files: (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <path d="M9 1.5H4.2A1.2 1.2 0 0 0 3 2.7v10.6a1.2 1.2 0 0 0 1.2 1.2h7.6a1.2 1.2 0 0 0 1.2-1.2V5.5L9 1.5Z" />
      <path d="M9 1.5v4h4" />
    </svg>
  ),
  contributors: (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <circle cx="6" cy="5.5" r="2.4" />
      <path d="M1.8 13.5a4.6 4.6 0 0 1 8.4 0M10.6 3.4a2.4 2.4 0 0 1 0 4.3M11.8 13.5a4.6 4.6 0 0 0-1.3-3.2" strokeLinecap="round" />
    </svg>
  ),
};

function Stat({ icon, value, label }: { icon: React.ReactNode; value: number | string; label: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-muted">
        <span className="shrink-0">{icon}</span>
        <span className="text-base font-semibold tabular-nums text-foreground">{value}</span>
      </div>
      <div className="mt-0.5 truncate text-[11px] text-muted">{label}</div>
    </div>
  );
}

function AvatarStack({
  logins,
  avatarByLogin,
  total,
}: {
  logins: string[];
  avatarByLogin: Record<string, string | null | undefined>;
  total: number;
}) {
  const shown = logins.slice(0, 3);
  // uniqueAuthors counts commit authors with no linked GitHub account too, so
  // the overflow is measured against it rather than against the login list —
  // otherwise a branch with two email-only contributors silently reads as
  // having fewer people on it than it did.
  const overflow = Math.max(0, total - shown.length);
  // No known logins at all means this branch predates contributor syncing (or
  // every author is email-only). A lone "+2" chip floating with no faces
  // beside it reads as a bug rather than as data, and the Contributors stat
  // already states the count — so render nothing.
  if (shown.length === 0) return null;

  return (
    <div className="flex items-center -space-x-1.5">
      {shown.map((login) => {
        const url = avatarByLogin[login];
        return url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={login}
            src={url}
            alt={login}
            title={login}
            className="h-6 w-6 rounded-full border-2 border-surface object-cover"
          />
        ) : (
          <span
            key={login}
            title={login}
            className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-surface bg-surface-sunken text-[9px] font-semibold text-muted"
          >
            {initials(login)}
          </span>
        );
      })}
      {overflow > 0 && (
        <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-surface bg-surface-sunken text-[9px] font-semibold text-muted">
          +{overflow}
        </span>
      )}
    </div>
  );
}

const fmtShortDate = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function BranchCard({
  branch,
  at,
  owner,
  repoName,
  avatarByLogin,
  onSelect,
  compact = false,
  selected = false,
  dimmed = false,
}: {
  branch: TimelineBranch;
  /** When this row sits on the timeline — merge time for a merged branch, creation for an open one. Lived in the left rail before that column was removed. */
  at?: Date;
  owner: string;
  repoName: string;
  avatarByLogin: Record<string, string | null | undefined>;
  /** The whole card is the control that retargets the commits panel. */
  onSelect?: (branchName: string) => void;
  /** Period rows show several cards at once and trade the stat block for a single line. */
  compact?: boolean;
  /** This branch is the one the commits panel is showing. */
  selected?: boolean;
  /** Some *other* branch is selected, so this one recedes. */
  dimmed?: boolean;
}) {
  const color = branchColor(branch.colorIndex);
  const isMerged = branch.mergedAt !== null;

  const statusStyle = isMerged
    ? { backgroundColor: "var(--success-soft)", color: "var(--success)" }
    : { backgroundColor: "var(--info-soft)", color: "var(--info)" };

  const branchUrl = `https://github.com/${owner}/${repoName}/tree/${branch.name}`;
  const prUrl = branch.prNumber ? `https://github.com/${owner}/${repoName}/pull/${branch.prNumber}` : null;

  return (
    <div
      role={onSelect ? "button" : undefined}
      tabIndex={onSelect ? 0 : undefined}
      aria-pressed={onSelect ? selected : undefined}
      onClick={onSelect ? () => onSelect(branch.name) : undefined}
      onKeyDown={
        onSelect
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect(branch.name);
              }
            }
          : undefined
      }
      className={`rounded-2xl border bg-surface transition-all duration-150 ${
        onSelect ? "cursor-pointer" : ""
      } ${
        selected
          ? "border-accent"
          : dimmed
            ? "border-border opacity-45 hover:opacity-100"
            : "border-border shadow-card hover:border-border-strong"
      } ${compact ? "px-3.5 py-2.5" : "p-4"}`}
      /* Selection reads as depth, not just colour: the chosen card lifts off
         the page while the others recede. The ring is a box-shadow rather
         than a thicker border so selecting never shifts the row by a pixel. */
      style={
        selected
          ? { boxShadow: "0 0 0 1px var(--accent), 0 8px 24px -6px rgba(0,0,0,0.45)", transform: "translateY(-1px)" }
          : undefined
      }
      aria-current={selected ? "true" : undefined}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <BranchIcon color={color} />
          <span className="truncate font-mono text-sm font-semibold" style={{ color }} title={branch.name}>
            {branch.name}
          </span>
          {/* Sits beside the name rather than inside a menu — opening the PR
              is the one thing here that leaves the app, so it shouldn't be
              two clicks deep. stopPropagation keeps it from also selecting
              the card it lives on. */}
          <a
            href={prUrl ?? branchUrl}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            title={prUrl ? `Open pull request #${branch.prNumber}` : "Open branch on GitHub"}
            className="flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-muted hover:bg-surface-sunken hover:text-accent-ink dark:hover:text-accent"
          >
            {prUrl && <span className="tabular-nums">#{branch.prNumber}</span>}
            <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M9 2.5h4.5V7M13 3l-6.5 6.5" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3" strokeLinecap="round" />
            </svg>
          </a>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize" style={statusStyle}>
            {isMerged ? "Merged" : "Open"}
          </span>
        </div>
      </div>

      {compact ? (
        <div className="mt-1.5 flex items-center justify-between gap-3">
          <span className="truncate text-[11px] tabular-nums text-muted">
            {at && `${fmtShortDate(at)} · `}
            {branch.commitCount} {branch.commitCount === 1 ? "commit" : "commits"}
            {branch.changedFiles !== null && ` · ${branch.changedFiles} files`}
            {` · ${branch.uniqueAuthors} ${branch.uniqueAuthors === 1 ? "contributor" : "contributors"}`}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            {branch.labels.slice(0, 2).map((label) => (
              <span key={label} className="rounded-md bg-surface-sunken px-1.5 py-0.5 text-[10px] text-muted">
                {label}
              </span>
            ))}
            <AvatarStack logins={branch.contributorLogins} avatarByLogin={avatarByLogin} total={branch.uniqueAuthors} />
          </div>
        </div>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-3 gap-3 border-t border-border pt-3">
            <Stat icon={STAT_ICONS.commits} value={branch.commitCount} label="Commits" />
            <Stat icon={STAT_ICONS.files} value={branch.changedFiles ?? "—"} label="Files changed" />
            <Stat
              icon={STAT_ICONS.contributors}
              value={branch.uniqueAuthors}
              label={branch.uniqueAuthors === 1 ? "Contributor" : "Contributors"}
            />
          </div>

          <div className="mt-3 flex items-end justify-between gap-3">
            <div className="flex min-w-0 flex-wrap gap-1.5">
              {/* Real GitHub PR labels, not an inferred category — the repo's
                  own vocabulary is more meaningful than anything guessed from
                  file paths, and it's data the sync already had. */}
              {branch.labels.slice(0, 4).map((label) => (
                <span key={label} className="rounded-md bg-surface-sunken px-2 py-0.5 text-[11px] text-muted">
                  {label}
                </span>
              ))}
            </div>
            <AvatarStack logins={branch.contributorLogins} avatarByLogin={avatarByLogin} total={branch.uniqueAuthors} />
          </div>
        </>
      )}
    </div>
  );
}
