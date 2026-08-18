import Link from "next/link";
import type { ReactNode } from "react";
import { BranchThumbnail, type ThumbnailBranch } from "@/components/branch-thumbnail";
import { StatusPill, type SyncStatus } from "@/components/status-pill";

const TABS = [
  { key: "timeline", label: "Timeline", href: "" },
  { key: "changelog", label: "Changelog", href: "/changelog" },
  { key: "contributors", label: "Contributors", href: "/contributors" },
  { key: "issues", label: "Issues", href: "/issues" },
] as const;

export function RepoShell({
  repo,
  status,
  topBranches,
  activeTab,
  children,
}: {
  repo: { id: string; owner: string; name: string };
  status: SyncStatus;
  topBranches: ThumbnailBranch[];
  activeTab: (typeof TABS)[number]["key"];
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 md:px-8 2xl:max-w-[1700px]">
        <Link href="/" className="text-sm text-muted hover:text-foreground">
          &larr; back
        </Link>

        <div className="mt-4 flex items-center gap-3">
          <div className="flex h-11 w-16 items-center justify-center rounded-xl border border-border bg-surface shadow-card">
            <BranchThumbnail branches={topBranches} width={56} height={30} />
          </div>
          <div>
            <div className="text-lg font-semibold">{repo.name}</div>
            <div className="flex items-center gap-2 text-xs text-muted">
              {repo.owner}
              <StatusPill status={status} />
            </div>
          </div>
        </div>

        <nav className="mt-5 flex gap-1 border-b border-border">
          {TABS.map((t) => (
            <Link
              key={t.key}
              href={`/repos/${repo.id}${t.href}`}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
                activeTab === t.key
                  ? "border-accent text-accent-ink dark:text-accent"
                  : "border-transparent text-muted hover:text-foreground"
              }`}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      </div>
      {children}
    </div>
  );
}
