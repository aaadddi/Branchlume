import { prisma } from "@/lib/prisma";

/** Public repos are open to everyone; private ones require a RepoAccess row for this user. */
export async function userCanReadRepo(
  repo: { id: string; isPrivate: boolean },
  userId: string | null
): Promise<boolean> {
  if (!repo.isPrivate) return true;
  if (!userId) return false;
  const access = await prisma.repoAccess.findUnique({
    where: { userId_repoId: { userId, repoId: repo.id } },
  });
  return access !== null;
}
