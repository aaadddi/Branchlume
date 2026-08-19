"use client";

import { useRouter, useSearchParams, usePathname } from "next/navigation";
import type { DigestableBranch } from "@/lib/digest-queries";

/**
 * A plain <select> that navigates to `?branch=<name>`, not client state — the
 * server component that owns this page reads the param and fetches the right
 * digest. Client Component only because a <select>'s onChange needs a real
 * event handler; everything downstream of the navigation stays server-driven.
 */
export function BranchDigestPicker({ branches, selected }: { branches: DigestableBranch[]; selected: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  function onChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const params = new URLSearchParams(searchParams.toString());
    if (e.target.value) params.set("branch", e.target.value);
    else params.delete("branch");
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  }

  if (branches.length === 0) return null;

  return (
    <select
      value={selected ?? ""}
      onChange={onChange}
      className="rounded-lg border border-border bg-surface px-2 py-1 text-[11px] text-muted-faint hover:text-foreground focus:outline-none"
    >
      <option value="">While you were away</option>
      {branches.map((b) => (
        <option key={b.name} value={b.name}>
          {b.name}
          {b.isOpen ? " (open)" : ""}
          {b.hasDigest ? " ✓" : ""}
        </option>
      ))}
    </select>
  );
}
