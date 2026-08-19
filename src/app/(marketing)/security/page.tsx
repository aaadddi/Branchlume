type Fact = { label: string; detail: string };
type Section = { title: string; intro?: string; facts: Fact[] };

const SECTIONS: Section[] = [
  {
    title: "When you sign in",
    intro: "GitHub sign-in requests the smallest scope that works, on purpose.",
    facts: [
      {
        label: "Profile & email",
        detail: "read:user and user:email — your public GitHub profile and the email tied to your account.",
      },
      {
        label: "Nothing more",
        detail:
          "We deliberately don't request the repo scope. Classic GitHub OAuth has no scope narrower than repo for reading private code, and that scope also grants write access — full read/write to code, issues, PRs, and settings. Asking for it just to read commit history isn't a trade we're willing to make, so private-repo support waits on a proper GitHub App instead.",
      },
    ],
  },
  {
    title: "When you add a repo",
    intro: "This is what actually builds the timeline — commit and branch metadata pulled from GitHub's API, not the code itself.",
    facts: [
      {
        label: "Commits",
        detail: "SHA, timestamp, message, and the author's name/login/email as GitHub attaches them to the commit.",
      },
      {
        label: "Branches & PRs",
        detail: "Branch names, merge points, and merged pull request metadata (title, author, timing) — this is what draws each branch as its own lane.",
      },
      {
        label: "Releases",
        detail: "Tag names and the commit each one points at.",
      },
      {
        label: "Your token, briefly",
        detail: "There's no shared token of ours involved anywhere. If the repo was added through our GitHub App, sync uses that app's installation access, scoped to exactly the repos it was granted. Otherwise it uses the OAuth token of whoever added it — or, for the background refresh that keeps already-added repos current, whichever signed-in account with access to that repo has a usable token on file, so syncing doesn't stop just because you're signed out at the moment.",
      },
    ],
  },
  {
    title: "When you open a specific commit or branch",
    intro: "The full timeline stays lightweight by fetching detail only when you click in — and caching it forever, since merged git history never changes.",
    facts: [
      {
        label: "Full commit message & file list",
        detail: "Not just the headline — plus which files a commit touched, with per-file add/delete counts.",
      },
      {
        label: "Avatar URLs",
        detail: "Shown next to a branch's contributor list.",
      },
      {
        label: "Never the diff itself",
        detail: "We store which files changed and by how much, not the changed lines. The actual patch content is never fetched or stored.",
      },
    ],
  },
  {
    title: "What we intentionally don't do",
    facts: [
      { label: "No tracking", detail: "No analytics or advertising scripts run on this site. Nothing about your visit is sent to a third party." },
      { label: "No passwords", detail: "GitHub OAuth is the only way to sign in — there's no password of ours to leak." },
      { label: "No selling, no sharing", detail: "There's no ad business or data buyer here to sell to — this is a small, independently-run project." },
    ],
  },
  {
    title: "Still on our list",
    intro: "This is a young project built and run by one person, not a company with a security team — here's what's still catching up to that reality.",
    facts: [
      {
        label: "Encryption at rest for stored tokens",
        detail: "OAuth tokens live in the database as GitHub returns them today. Column-level encryption is planned before this is anything more than casual, personal use.",
      },
      {
        label: "Self-serve deletion",
        detail: "There's no delete button yet for a synced repo or your account. Until there is, asking gets it removed by hand — this isn't a place your data goes to disappear into.",
      },
    ],
  },
];

export default function SecurityPage() {
  return (
    // w-full: this is a flex item of <main> (layout.tsx) — without it,
    // mx-auto's auto-margins make it shrink-to-fit its own content instead
    // of stretching, so the max-w cap wouldn't reliably apply.
    <div className="mx-auto w-full max-w-2xl px-4 py-12 sm:px-6 sm:py-14 md:px-8 lg:max-w-3xl">
      <p className="font-mono text-xs font-semibold uppercase tracking-widest text-accent-ink dark:text-accent">
        Security &amp; data
      </p>
      <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">How we handle your data</h1>
      <p className="mt-4 max-w-lg text-sm text-muted">
        We&rsquo;d rather tell you exactly what this app does with your GitHub data than ask you to trust a badge.
        Everything below is accurate to how Branchlume actually works today, gaps included.
      </p>

      <div className="mt-8 rounded-2xl border border-accent/30 bg-accent/[0.06] p-5">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-accent-ink dark:text-accent">
          Short version
        </p>
        <ul className="flex flex-col gap-1.5 text-sm text-foreground">
          <li>We ask GitHub for your public profile and email — never write access to your code.</li>
          <li>We store commit and branch metadata for repos you add — never file contents or diffs.</li>
          <li>No analytics, no trackers, no selling your data. Full stop.</li>
        </ul>
      </div>

      <div className="mt-8 flex flex-col gap-6">
        {SECTIONS.map((section) => (
          <div key={section.title} className="rounded-2xl border border-border bg-surface p-5 shadow-card">
            <h2 className="text-sm font-semibold">{section.title}</h2>
            {section.intro && <p className="mt-1 text-sm text-muted">{section.intro}</p>}
            <dl className="mt-4 flex flex-col gap-3">
              {section.facts.map((fact) => (
                <div key={fact.label} className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
                  <dt className="shrink-0 text-sm font-medium sm:w-44">{fact.label}</dt>
                  <dd className="text-sm text-muted">{fact.detail}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>

      <p className="mt-8 text-xs text-muted-faint">
        Questions about any of this? Reach out to whoever pointed you here — this page will be kept current as
        things change.
      </p>
    </div>
  );
}
