import Link from "next/link";
import { WidgetCard } from "@/components/dashboard/widget-card";
import type { DigestCard } from "@/lib/digest-queries";

function DigestIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M12 3v3M12 18v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M3 12h3M18 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
      <circle cx="12" cy="12" r="3.2" />
    </svg>
  );
}

function RepoDigest({ digest, generateAction }: { digest: DigestCard; generateAction: (formData: FormData) => void }) {
  const repoLabel = `${digest.owner}/${digest.name}`;

  return (
    <div className="border-t border-border py-4 first:border-t-0 first:pt-1">
      <div className="mb-2 flex items-center justify-between gap-3">
        <Link href={`/repos/${digest.repoId}`} className="truncate font-mono text-xs text-muted-faint hover:text-accent">
          {repoLabel}
        </Link>
        <form action={generateAction}>
          <input type="hidden" name="repoId" value={digest.repoId} />
          <button
            type="submit"
            className="shrink-0 rounded-lg border border-border px-2.5 py-1 text-[11px] text-muted hover:border-accent hover:text-accent-ink dark:hover:text-accent"
          >
            {digest.status === "ready" ? "Regenerate" : "Generate"}
          </button>
        </form>
      </div>

      {digest.status === "pending" && (
        <p className="text-sm text-muted-faint">
          No digest for this window yet — generating one runs in the background and takes a moment.
        </p>
      )}

      {digest.status === "empty" && <p className="text-sm text-muted-faint">Nothing landed in the last 24 hours.</p>}

      {digest.status === "failed" && (
        <p className="text-sm text-danger">Couldn&rsquo;t generate this digest{digest.error ? `: ${digest.error}` : "."}</p>
      )}

      {digest.status === "ready" && digest.body && (
        <div>
          <p className="text-sm font-medium text-foreground">{digest.body.headline}</p>
          <p className="mt-0.5 text-xs text-muted-faint">
            {digest.commitCount} commit{digest.commitCount === 1 ? "" : "s"} in the last 24 hours
          </p>

          <ul className="mt-3 space-y-3">
            {digest.body.narratives.map((n, i) => (
              <li key={i} className="border-l-2 border-border pl-3">
                <p className="text-sm font-medium text-foreground">{n.title}</p>
                <p className="mt-0.5 text-sm text-muted">{n.summary}</p>
                {/* Citations: an unverifiable summary of code you didn't read is
                    worse than none, so every narrative links back to what it
                    was derived from. */}
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-faint">
                  {n.commitShas.slice(0, 4).map((sha) => (
                    <span key={sha} className="font-mono">
                      {sha.slice(0, 7)}
                    </span>
                  ))}
                  {n.commitShas.length > 4 && <span>+{n.commitShas.length - 4} more</span>}
                  {n.files.length > 0 && <span className="truncate">· {n.files.slice(0, 3).join(", ")}</span>}
                </div>
              </li>
            ))}
          </ul>

          {digest.body.minorNote && <p className="mt-3 text-xs text-muted-faint">{digest.body.minorNote}</p>}
        </div>
      )}
    </div>
  );
}

export function DigestWidget({
  digests,
  generateAction,
}: {
  digests: DigestCard[];
  generateAction: (formData: FormData) => void;
}) {
  return (
    <WidgetCard title="While you were away" color="var(--branch-violet)" icon={<DigestIcon />}>
      {digests.length === 0 ? (
        <p className="py-2 text-sm text-muted-faint">
          No repos have AI digests turned on yet. Enable one in{" "}
          <Link href="/manage-repos" className="text-accent hover:underline">
            Manage repos
          </Link>
          .
        </p>
      ) : (
        digests.map((d) => <RepoDigest key={d.repoId} digest={d} generateAction={generateAction} />)
      )}
    </WidgetCard>
  );
}
