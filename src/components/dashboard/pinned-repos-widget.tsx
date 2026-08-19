import Link from "next/link";
import { BranchThumbnail, type ThumbnailBranch } from "@/components/branch-thumbnail";
import { StatusPill, type SyncStatus } from "@/components/status-pill";
import { WidgetCard } from "@/components/dashboard/widget-card";

export type PinnedRepoCard = {
  repoId: string;
  owner: string;
  name: string;
  status: SyncStatus;
  branches: ThumbnailBranch[];
  commitCount: number;
  branchCount: number;
};

export type PinnableRepo = { repoId: string; owner: string; name: string };

/**
 * The one multi-instance widget — always renders (even with zero pins) so
 * the "pin a repo" picker has somewhere to live. Unpin is a plain form
 * submit (bound server action per card), no client JS needed; same for the
 * add-picker below it, which is just a native <select> + submit.
 */
export function PinnedReposWidget({
  repos,
  availableRepos,
  pinAction,
  unpinAction,
}: {
  repos: PinnedRepoCard[];
  availableRepos: PinnableRepo[];
  pinAction: (formData: FormData) => Promise<void>;
  unpinAction: (repoId: string) => Promise<void>;
}) {
  return (
    <WidgetCard
      title="Pinned repos"
      color="var(--accent)"
      icon={
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M12 2a6 6 0 0 0-6 6c0 4.5 6 12 6 12s6-7.5 6-12a6 6 0 0 0-6-6z" />
          <circle cx="12" cy="8" r="2" />
        </svg>
      }
    >
      {repos.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">Pin a repo to feature it here.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 py-1 sm:grid-cols-2">
          {repos.map((r) => (
            <div key={r.repoId} className="rounded-xl border border-border p-3">
              <div className="flex items-start justify-between gap-2">
                <Link href={`/repos/${r.repoId}`} className="min-w-0 flex-1 truncate text-sm font-medium text-foreground hover:underline">
                  {r.owner}/{r.name}
                </Link>
                <form action={unpinAction.bind(null, r.repoId)}>
                  <button
                    type="submit"
                    title="Unpin"
                    aria-label={`Unpin ${r.owner}/${r.name}`}
                    className="shrink-0 text-muted-faint hover:text-foreground"
                  >
                    &times;
                  </button>
                </form>
              </div>
              <div className="my-2 rounded-lg bg-surface-sunken px-2 py-2">
                <BranchThumbnail branches={r.branches} width={220} height={40} className="w-full" />
              </div>
              <div className="flex items-center justify-between text-xs text-muted-faint">
                <span>
                  {r.commitCount} commits · {r.branchCount} branches
                </span>
                <StatusPill status={r.status} />
              </div>
            </div>
          ))}
        </div>
      )}

      {availableRepos.length > 0 && (
        <form action={pinAction} className="mt-3 flex items-center gap-2">
          <select
            name="repoId"
            required
            defaultValue=""
            className="flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs outline-none focus:border-accent"
          >
            <option value="" disabled>
              Pin a repo…
            </option>
            {availableRepos.map((r) => (
              <option key={r.repoId} value={r.repoId}>
                {r.owner}/{r.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
          >
            Pin
          </button>
        </form>
      )}
    </WidgetCard>
  );
}
