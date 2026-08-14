import Link from "next/link";
import type { ReactNode } from "react";
import { BranchThumbnail, type ThumbnailBranch } from "@/components/branch-thumbnail";
import { Sparkline } from "@/components/sparkline";
import type { DailyPoint } from "@/lib/trend";
import type { RepoStats } from "@/lib/repo-cards";

export function RepoGridCard({
  href,
  owner,
  name,
  isPrivate,
  branches,
  sparkline,
  stats,
  status,
}: {
  href?: string;
  owner: string;
  name: string;
  isPrivate?: boolean;
  branches?: ThumbnailBranch[];
  sparkline?: DailyPoint[];
  stats: RepoStats;
  status: ReactNode;
}) {
  const body = (
    <div
      className={`flex h-full flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-card transition-shadow ${
        href ? "hover:shadow-[0_1px_2px_rgba(28,28,34,0.06),0_12px_28px_-10px_rgba(28,28,34,0.18)]" : ""
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">
            {owner}/{name}
          </span>
          {isPrivate && (
            <span className="shrink-0 rounded-full border border-border px-1.5 py-0.5 text-[10px] text-muted">
              private
            </span>
          )}
        </div>
        <div className="shrink-0">{status}</div>
      </div>

      {/* The branch topology is this app's signature shape — same curve math
          as the full timeline, generated from each repo's own synced data,
          so it earns center stage here rather than a thumbnail-sized icon. */}
      <BranchThumbnail branches={branches ?? []} width={280} height={34} className="w-full" />

      <div className="flex items-end justify-between gap-4">
        <div>
          <div className="font-mono text-2xl font-semibold tabular-nums">{stats.commitCount.toLocaleString()}</div>
          <div className="text-[10px] uppercase tracking-wide text-muted-faint">commits</div>
        </div>
        <div className="flex gap-4">
          <MinorStat value={stats.branchCount} label="branches" />
          <MinorStat value={stats.contributorCount} label="people" />
        </div>
      </div>

      {/* Always rendered, not just when there's enough data — Sparkline
          itself draws a flat baseline for <2 points, which keeps every
          card's footer the same height instead of some ending abruptly. */}
      <Sparkline id={`grid-${owner}-${name}`} points={sparkline ?? []} width={280} height={36} className="mt-auto w-full" />
    </div>
  );

  return href ? (
    <Link href={href} className="block h-full">
      {body}
    </Link>
  ) : (
    body
  );
}

function MinorStat({ value, label }: { value: number; label: string }) {
  return (
    <div className="text-right">
      <div className="font-mono text-sm tabular-nums text-muted">{value.toLocaleString()}</div>
      <div className="text-[10px] uppercase tracking-wide text-muted-faint">{label}</div>
    </div>
  );
}
