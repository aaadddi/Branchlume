import { redirect } from "next/navigation";
import Link from "next/link";
import { auth, signIn } from "@/auth";
import { prisma } from "@/lib/prisma";
import { BranchThumbnail } from "@/components/branch-thumbnail";
import { getTopBranchesByRepo, getRepoStatsByRepo } from "@/lib/repo-cards";
import { RotatingAudience } from "@/components/landing/rotating-audience";

async function connectGitHub() {
  "use server";
  // Not straight to /dashboard — this hands off to /api/github/connect,
  // which chains in the GitHub App install/authorize screen (if not already
  // connected) before landing on the dashboard, so picking private repos
  // happens as part of one continuous sign-in flow rather than a separate
  // trip through Settings afterward.
  await signIn("github", { redirectTo: "/api/github/connect" });
}

function formatCompact(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n);
}

export default async function Home() {
  const session = await auth();
  // Signed-in visitors land on their dashboard, not the marketing page —
  // "/" is the logged-out front door only.
  if (session?.user) redirect("/dashboard");

  const repos = await prisma.repo.findMany({ where: { featured: true }, orderBy: { createdAt: "desc" } });
  const repoIds = repos.map((r) => r.id);
  const [branchMap, statsMap] = await Promise.all([
    getTopBranchesByRepo(repoIds),
    getRepoStatsByRepo(repoIds),
  ]);

  const demoRepos = repos
    .map((r) => ({
      ...r,
      branches: branchMap.get(r.id) ?? [],
      stats: statsMap.get(r.id) ?? { commitCount: 0, branchCount: 0, contributorCount: 0 },
    }))
    .sort((a, b) => b.stats.commitCount - a.stats.commitCount);

  return (
    // w-full: this is a flex item of <main> (layout.tsx) — without it,
    // mx-auto's auto-margins on the sections below would make this whole
    // page size to its own content's shrink-to-fit width instead of
    // stretching (see the identical fix on the dashboard page).
    <div className="w-full">
      {/* This page's palette (dotted paper background, signal-orange accent,
          floating cards) is a deliberate one-off marketing look, kept out of
          globals.css on purpose — it isn't meant to apply anywhere else in
          the app, so every color here is a literal, not a shared token. */}
      <div className="mx-auto max-w-[1440px] px-4 pt-6">
        <div
          className="relative overflow-hidden rounded-[28px] border border-[#E3E4E8] bg-white px-6 pb-16 pt-20 sm:px-8"
          style={{ backgroundImage: "radial-gradient(circle, #DDDFE4 1px, transparent 1px)", backgroundSize: "22px 22px" }}
        >
          <div aria-hidden className="pointer-events-none absolute inset-[-10%] opacity-55 blur-[60px]">
            <span className="absolute -left-[6%] -top-[8%] h-[340px] w-[340px] rounded-full" style={{ background: "radial-gradient(circle, #FFB199 0%, transparent 70%)" }} />
            <span className="absolute -right-[8%] top-[4%] h-[380px] w-[380px] rounded-full" style={{ background: "radial-gradient(circle, #A9C4FF 0%, transparent 70%)" }} />
            <span className="absolute bottom-[-18%] left-[32%] h-[320px] w-[320px] rounded-full" style={{ background: "radial-gradient(circle, #B9F0D6 0%, transparent 70%)" }} />
            <span className="absolute bottom-[-14%] right-[22%] h-[260px] w-[260px] rounded-full" style={{ background: "radial-gradient(circle, #D6CBFF 0%, transparent 70%)" }} />
          </div>

          {/* Floating illustrative cards — decorative UI chrome around the hero, not a claim about real activity (unlike the demo grid below, which is real data). */}
          <div className="absolute left-[6%] top-[68px] z-[3] hidden w-[210px] -rotate-[4deg] rounded-[10px] border border-[#E3E4E8] border-t-[3px] border-t-[#FF5C28] bg-white p-3 shadow-[0_20px_40px_-18px_rgba(20,21,26,0.22)] lg:block">
            <div className="mb-2 font-mono text-[9.5px] text-[#9698A1]">acme/checkout-service</div>
            <svg width="100%" viewBox="0 0 180 46" role="img" aria-label="Mini branch preview">
              <line x1="6" y1="24" x2="174" y2="24" stroke="#FF5C28" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M50 24 C 65 24, 65 10, 80 10 L 100 10 C 115 10, 115 24, 130 24" fill="none" stroke="#4C8DFF" strokeWidth="1.3" />
              <circle cx="50" cy="24" r="3" fill="#FF5C28" />
              <circle cx="130" cy="24" r="3" fill="#FF5C28" />
            </svg>
          </div>

          <div className="absolute left-[2%] top-[240px] z-[3] hidden w-[168px] rotate-[3deg] rounded-[10px] border border-[#E3E4E8] border-t-[3px] border-t-[#4C8DFF] bg-white p-3 shadow-[0_20px_40px_-18px_rgba(20,21,26,0.22)] lg:block">
            <div className="mb-2 flex">
              <span className="h-6 w-6 rounded-full border-2 border-white text-center text-[9px] font-bold leading-[20px] text-white" style={{ background: "#4C8DFF" }}>JD</span>
              <span className="-ml-2 h-6 w-6 rounded-full border-2 border-white text-center text-[9px] font-bold leading-[20px] text-white" style={{ background: "#1FAE73" }}>RK</span>
              <span className="-ml-2 h-6 w-6 rounded-full border-2 border-white text-center text-[9px] font-bold leading-[20px] text-white" style={{ background: "#8B7CF6" }}>MS</span>
            </div>
            <p className="text-[11.5px] font-semibold text-[#14151A]">4 contributors</p>
            <span className="text-[10.5px] text-[#6B6D76]">on feature/api</span>
          </div>

          <div className="absolute right-[4%] top-[82px] z-[3] hidden w-[210px] rotate-[4deg] rounded-[10px] border border-[#E3E4E8] border-t-[3px] border-t-[#F0A020] bg-white p-3 shadow-[0_20px_40px_-18px_rgba(20,21,26,0.22)] lg:block">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "#F0A020" }} />
              <div>
                <p className="text-[11.5px] font-semibold text-[#14151A]">feature/refunds</p>
                <span className="mt-0.5 block text-[10.5px] text-[#6B6D76]">No activity in 34 days</span>
              </div>
            </div>
          </div>

          <div className="absolute right-[1%] top-[268px] z-[3] hidden w-[232px] -rotate-[3deg] rounded-[10px] border border-[#E3E4E8] border-t-[3px] border-t-[#8B7CF6] bg-white p-3 shadow-[0_20px_40px_-18px_rgba(20,21,26,0.22)] lg:block">
            <div className="flex items-center gap-2">
              <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: "#8B7CF6" }} />
              <p className="text-[11.5px] text-[#14151A]">
                <b className="font-bold">Miguel</b> merged hotfix/audit
              </p>
              <span className="ml-auto shrink-0 font-mono text-[10px] text-[#9698A1]">4h ago</span>
            </div>
          </div>

          <div className="relative z-[5] mx-auto max-w-[760px] text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#E3E4E8] bg-white px-3.5 py-1.5 pl-2.5 font-mono text-[11px] uppercase tracking-[0.1em] text-[#14151A] shadow-[0_6px_16px_-8px_rgba(20,21,26,0.15)]">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#FF5C28" }} />
              Repo activity, visualized
            </span>

            <h1 className="mt-[18px] text-[clamp(34px,5.6vw,60px)] font-bold leading-[1.08] tracking-[-0.03em] text-[#14151A]">
              Branches, made easy
              <br />
              <span className="text-[#B7B9C1]">to follow</span>
            </h1>

            <div className="mt-[26px] flex h-14 items-center justify-center gap-3 text-[clamp(20px,2.6vw,28px)] font-semibold tracking-[-0.01em] text-[#14151A]">
              <span>Built for</span>
              <RotatingAudience />
            </div>

            <p className="mx-auto mb-[34px] mt-[22px] max-w-[480px] text-[16.5px] leading-[1.6] text-[#6B6D76]">
              Branchlume turns your repo&rsquo;s commit history into a visual timeline &mdash; who&rsquo;s working
              on what, what&rsquo;s stale, what just shipped.
            </p>

            <form action={connectGitHub} className="mb-2.5 flex justify-center gap-3">
              <button className="inline-flex items-center gap-2 rounded-[10px] bg-[#FF5C28] px-5 py-[11px] text-sm font-semibold text-white shadow-[0_8px_20px_-8px_rgba(255,92,40,0.55)] transition-transform hover:-translate-y-px hover:bg-[#ff6b3d]">
                Connect with GitHub
              </button>
            </form>
            <div className="font-mono text-[11.5px] text-[#9698A1]">Takes less than a minute to see your first repo</div>
          </div>
        </div>
      </div>

      <div className="h-16" />

      <section id="demos" className="mx-auto max-w-[1180px] px-6 py-16 sm:py-20">
        <div className="mx-auto mb-12 max-w-[580px] text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#E3E4E8] bg-white px-3.5 py-1.5 pl-2.5 font-mono text-[11px] uppercase tracking-[0.1em] text-[#14151A] shadow-[0_6px_16px_-8px_rgba(20,21,26,0.15)]">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#FF5C28" }} />
            See it in action
          </span>
          <h2 className="mt-3.5 text-[clamp(24px,3.2vw,34px)] font-bold tracking-[-0.02em] text-[#14151A]">
            Real repos, already synced &mdash; no signup needed
          </h2>
          <p className="mt-3 text-[15.5px] leading-[1.6] text-[#6B6D76]">
            These are live timelines already tracked on Branchlume, with real commit and contributor data. Click
            one to look around before connecting your own.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-[18px] sm:grid-cols-2 lg:grid-cols-3">
          {demoRepos.map((r) => (
            <Link
              key={r.id}
              href={`/repos/${r.id}`}
              className="block rounded-2xl border border-[#E3E4E8] bg-white p-4 pb-5 transition-transform hover:-translate-y-[3px] hover:shadow-[0_24px_40px_-22px_rgba(20,21,26,0.25)]"
            >
              <div className="mb-3.5 flex items-center gap-2.5">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#F2F3F5]">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#14151A" strokeWidth="1.7">
                    <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22" />
                  </svg>
                </div>
                <div>
                  <b className="block text-[14.5px] font-semibold text-[#14151A]">
                    {r.owner}/{r.name}
                  </b>
                </div>
              </div>
              <div className="mb-3.5 rounded-[10px] bg-[#FAFAFB] px-2 py-2.5">
                <BranchThumbnail branches={r.branches} width={260} height={56} className="w-full" />
              </div>
              <div className="mb-3.5 flex justify-between font-mono text-[11.5px] text-[#6B6D76]">
                <span>{formatCompact(r.stats.commitCount)} commits</span>
                <span>{formatCompact(r.stats.contributorCount)} contributors</span>
              </div>
              <span className="flex items-center gap-1.5 text-[13px] font-semibold text-[#FF5C28]">View live demo &rarr;</span>
            </Link>
          ))}
          {demoRepos.length === 0 && (
            <p className="col-span-full rounded-2xl border border-dashed border-[#E3E4E8] px-4 py-6 text-center text-sm text-[#9698A1]">
              No featured repos yet.
            </p>
          )}
        </div>
      </section>

      <section id="features" className="mx-auto max-w-[1180px] px-6 py-16 sm:py-20">
        <div className="mx-auto mb-12 max-w-[580px] text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#E3E4E8] bg-white px-3.5 py-1.5 pl-2.5 font-mono text-[11px] uppercase tracking-[0.1em] text-[#14151A] shadow-[0_6px_16px_-8px_rgba(20,21,26,0.15)]">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#FF5C28" }} />
            What you get
          </span>
          <h2 className="mt-3.5 text-[clamp(24px,3.2vw,34px)] font-bold tracking-[-0.02em] text-[#14151A]">
            Everything you&rsquo;d piece together yourself, already laid out
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#E3E4E8] bg-white p-5">
            <div className="mb-4 flex h-[34px] w-[34px] items-center justify-center rounded-[9px]" style={{ background: "#FFE9E0" }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#FF5C28" strokeWidth="2"><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></svg>
            </div>
            <h4 className="mb-1.5 text-[14.5px] font-semibold text-[#14151A]">Branch health</h4>
            <p className="text-[13px] leading-[1.55] text-[#6B6D76]">Stale branches surface on their own &mdash; no cleanup sprint required to notice.</p>
          </div>
          <div className="rounded-2xl border border-[#E3E4E8] bg-white p-5">
            <div className="mb-4 flex h-[34px] w-[34px] items-center justify-center rounded-[9px]" style={{ background: "#E7EFFF" }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4C8DFF" strokeWidth="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>
            </div>
            <h4 className="mb-1.5 text-[14.5px] font-semibold text-[#14151A]">Contributors, per branch</h4>
            <p className="text-[13px] leading-[1.55] text-[#6B6D76]">See who&rsquo;s actually working on what &mdash; no need to ask in standup.</p>
          </div>
          <div className="rounded-2xl border border-[#E3E4E8] bg-white p-5">
            <div className="mb-4 flex h-[34px] w-[34px] items-center justify-center rounded-[9px]" style={{ background: "#E4F7EE" }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1FAE73" strokeWidth="2"><circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" /></svg>
            </div>
            <h4 className="mb-1.5 text-[14.5px] font-semibold text-[#14151A]">Zoom to any moment</h4>
            <p className="text-[13px] leading-[1.55] text-[#6B6D76]">Years of history at a glance, or drag into a single week for the detail.</p>
          </div>
          <div className="rounded-2xl border border-[#E3E4E8] bg-white p-5">
            <div className="mb-4 flex h-[34px] w-[34px] items-center justify-center rounded-[9px]" style={{ background: "#F0ECFE" }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8B7CF6" strokeWidth="2"><path d="M12 2L2 7l10 5 10-5-10-5z" /><path d="M2 17l10 5 10-5" /><path d="M2 12l10 5 10-5" /></svg>
            </div>
            <h4 className="mb-1.5 text-[14.5px] font-semibold text-[#14151A]">Understand activity</h4>
            <p className="text-[13px] leading-[1.55] text-[#6B6D76]">What shipped, what&rsquo;s in progress, what&rsquo;s gone quiet &mdash; no digging through git log.</p>
          </div>
        </div>
      </section>

      <section id="story" className="mx-auto max-w-[1180px] px-6 py-16 sm:py-20">
        <div className="flex flex-col items-start gap-5 rounded-[28px] border border-[#E3E4E8] bg-white p-7 sm:flex-row sm:p-11">
          <div className="shrink-0 font-serif text-[40px] leading-none" style={{ color: "#FFE9E0" }}>&ldquo;</div>
          <div>
            <p className="mb-4 text-[17px] leading-[1.6] text-[#14151A]">
              We kept opening five tabs just to answer &ldquo;what&rsquo;s the status of that branch.&rdquo;
              Branchlume is the tool we wanted &mdash; one glance, the whole story, no git commands.
            </p>
            <div className="text-[13px] font-semibold text-[#6B6D76]">
              The Branchlume team <span className="font-normal text-[#9698A1]">&mdash; why we built this</span>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1180px] px-6 pb-16 sm:pb-20">
        <div className="rounded-[28px] px-8 py-[72px] text-center text-white" style={{ background: "#14151A" }}>
          <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 pl-2.5 font-mono text-[11px] uppercase tracking-[0.1em] text-[#B7B9C1]">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#FF5C28" }} />
            Get started
          </span>
          <h2 className="mx-auto mt-4 max-w-[520px] text-[clamp(26px,3.6vw,38px)] font-bold tracking-[-0.02em]">
            Connect your GitHub account and see your first repo in under a minute.
          </h2>
          <p className="mb-7 mt-3 text-[15px] text-[#B7B9C1]">Free to start. No credit card.</p>
          <form action={connectGitHub}>
            <button className="inline-flex items-center gap-2 rounded-[10px] bg-[#FF5C28] px-5 py-[11px] text-sm font-semibold text-white shadow-[0_8px_20px_-8px_rgba(255,92,40,0.55)] transition-transform hover:-translate-y-px hover:bg-[#ff6b3d]">
              Connect with GitHub
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
