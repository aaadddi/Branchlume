import { redirect } from "next/navigation";
import { auth } from "@/auth";

// Intentionally empty for now — synced repos live in the sidebar
// (components/app-sidebar/sidebar.tsx) rather than a page-level list.
// This is where a real home/overview view will eventually go.
export default async function Dashboard() {
  const session = await auth();
  if (!session?.user) redirect("/");

  return (
    <div className="flex h-full items-center justify-center p-10">
      <p className="text-sm text-muted-faint">Nothing here yet.</p>
    </div>
  );
}
