"use client";

import { useTransition } from "react";

/**
 * Submits immediately on click. Takes the raw, unbound server action plus
 * plain digestId/rule props rather than a pre-bound closure — binding a
 * server action across more than one Server Component hop (page -> widget
 * -> row, in this app's case) doesn't reliably survive serialization to the
 * client; only the action reference itself is guaranteed passable. Calling
 * it here with the full argument list sidesteps the question entirely.
 */
export function RiskFlagCheckbox({
  checked,
  digestId,
  rule,
  toggleAction,
  label,
}: {
  checked: boolean;
  digestId: string;
  rule: string;
  toggleAction: (digestId: string, rule: string, reviewed: boolean) => Promise<void>;
  label: string;
}) {
  const [pending, startTransition] = useTransition();

  return (
    <input
      type="checkbox"
      checked={checked}
      disabled={pending}
      onChange={(e) => startTransition(() => toggleAction(digestId, rule, e.target.checked))}
      aria-label={checked ? `Mark "${label}" as not reviewed` : `Mark "${label}" as reviewed`}
      className="mt-[3px] h-3.5 w-3.5 shrink-0 cursor-pointer rounded-[3px] border-border accent-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
    />
  );
}
