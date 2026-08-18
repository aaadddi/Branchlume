"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { addRepoForUser, parseRepoInput, type SyncActionResult } from "@/lib/repos";

// Shared by the sidebar's collapsed layout revalidation and the /sync page —
// both need to sync a repo and then refresh the sidebar's repo list, which
// lives in the "(app)" layout rather than any one page.
export async function syncRepo(
  owner: string,
  name: string,
  isPrivate: boolean,
  installationId?: string
): Promise<SyncActionResult> {
  const session = await auth();
  if (!session?.user) return { ok: false, error: "unauthenticated" };
  const result = await addRepoForUser(session.user.id, owner, name, isPrivate, installationId);
  if (result.ok) revalidatePath("/dashboard", "layout");
  return result;
}

export async function submitRepo(
  _prevState: SyncActionResult | null,
  formData: FormData
): Promise<SyncActionResult> {
  const session = await auth();
  if (!session?.user) return { ok: false, error: "unauthenticated" };
  const input = formData.get("url") as string;
  const parsed = parseRepoInput(input);
  if (!parsed) return { ok: false, error: "invalid_input" };
  // Best-effort guess for a repo pasted by name rather than picked from the
  // user's own list — if it's actually private and they lack access, the
  // sync job will simply fail rather than silently mis-tagging visibility.
  const result = await addRepoForUser(session.user.id, parsed.owner, parsed.name, false);
  if (result.ok) revalidatePath("/dashboard", "layout");
  return result;
}
