import Link from "next/link";
import type { ReactNode } from "react";
import { BranchThumbnail, type ThumbnailBranch } from "@/components/branch-thumbnail";
import { Sparkline } from "@/components/sparkline";
import type { DailyPoint } from "@/lib/trend";

export function RepoCard({
  href,
  owner,
  name,
  description,
  isPrivate,
  meta,
  right,
  branches,
  sparkline,
}: {
  href?: string;
  owner: string;
  name: string;
  description?: string | null;
  isPrivate?: boolean;
  meta?: ReactNode;
  right?: ReactNode;
  /** Top branches for the card's own topology thumbnail — omit for repos with no synced branch data yet. */
  branches?: ThumbnailBranch[];
  /** Recent daily commit counts for the card's sparkline — omit for repos with no recent activity data yet. */
  sparkline?: DailyPoint[];
}) {
  const body = (
    <div
      className={`flex items-center gap-6 rounded-2xl border border-border bg-surface px-4 py-3 shadow-card transition-shadow ${
        href ? "hover:shadow-[0_1px_2px_rgba(28,28,34,0.06),0_12px_28px_-10px_rgba(28,28,34,0.18)]" : ""
      }`}
    >
      <div className="flex min-w-0 shrink-0 items-center gap-3">
        <BranchThumbnail branches={branches ?? []} width={56} height={26} className="w-14 shrink-0" />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">
              {owner}/{name}
            </span>
            {isPrivate && (
              <span className="shrink-0 rounded-full border border-border px-1.5 py-0.5 text-[10px] text-muted">
                private
              </span>
            )}
          </div>
          {description && <div className="truncate text-xs text-muted">{description}</div>}
        </div>
      </div>
      {/* A wide row (this is used at full page width) with only a name
          block and a right-aligned status cluster leaves a dead gap in the
          middle — meta fills that space instead of hiding under the name. */}
      {meta && <div className="hidden flex-1 items-center gap-8 font-mono text-xs text-muted-faint md:flex">{meta}</div>}
      <div className="ml-auto flex shrink-0 items-center gap-4">
        {sparkline && sparkline.length >= 2 && (
          <Sparkline id={`${owner}-${name}`} points={sparkline} width={72} height={24} className="hidden w-[72px] sm:block" />
        )}
        {right}
      </div>
    </div>
  );

  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}
