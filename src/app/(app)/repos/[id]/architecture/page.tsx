import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { repoSyncStatus } from "@/lib/repos";
import { RepoShell } from "@/components/repo-shell";
import { ArchitecturePanel } from "@/components/architecture-panel";

export default async function ArchitecturePage({ params }: PageProps<"/repos/[id]/architecture">) {
  const { id } = await params;
  const repo = await prisma.repo.findUnique({ where: { id } });
  if (!repo) notFound();

  const session = await auth();
  if (!(await userCanReadRepo(repo, session?.user?.id ?? null))) notFound();

  return (
    <RepoShell
      repo={repo}
      status={repoSyncStatus(repo)}
      lastSyncedAt={repo.lastSyncedAt}
      lastSyncError={repo.lastSyncError}
      archivedAt={repo.archivedAt}
      topBranches={[]}
      activeTab="timeline"
    >
      <ArchitecturePanel repoId={repo.id} owner={repo.owner} repoName={repo.name} />
    </RepoShell>
  );
}
