"use client";

import { useState } from "react";

/**
 * Was this insight any good?
 *
 * Sits in the provenance footer of every generated block, beside the model
 * name — the one place already reserved for "where did this come from", which
 * is the same question a verdict answers.
 *
 * Deliberately small and unpushy. The thumbs are muted until hovered and carry
 * no count or score: this is not a rating widget, it is a way to capture the
 * moment someone thinks "that's wrong" while they still remember why. A
 * thumbs-down opens a one-line note field, because "wrong" is a data point and
 * "it cited a PR unrelated to this commit" is a test case.
 */
export function InsightFeedback({ insightId, initial }: { insightId: string; initial?: boolean | null }) {
  const [helpful, setHelpful] = useState<boolean | null>(initial ?? null);
  const [note, setNote] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);

  const send = async (value: boolean, withNote?: string) => {
    // Optimistic: a verdict is cheap and the network is not the interesting
    // part. A failure surfaces, but the click never feels laggy.
    setHelpful(value);
    setFailed(false);
    try {
      const res = await fetch(`/api/insights/${insightId}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ helpful: value, note: withNote }),
      });
      if (!res.ok) throw new Error("failed");
      if (withNote !== undefined) {
        setSaved(true);
        setNoteOpen(false);
      }
    } catch {
      setFailed(true);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <Thumb
          direction="up"
          active={helpful === true}
          onClick={() => {
            setNoteOpen(false);
            void send(true);
          }}
        />
        <Thumb
          direction="down"
          active={helpful === false}
          onClick={() => {
            setNoteOpen(true);
            void send(false);
          }}
        />
        {failed && <span style={{ color: "var(--danger)" }}>couldn&rsquo;t save</span>}
        {saved && !failed && <span style={{ color: "var(--success)" }}>thanks</span>}
      </div>

      {noteOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(false, note);
          }}
          className="flex items-center gap-1.5"
        >
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            autoFocus
            placeholder="What was wrong with it?"
            className="w-full rounded border border-border bg-background px-2 py-1 font-sans text-[11px]"
          />
          <button
            type="submit"
            className="shrink-0 rounded border border-border px-2 py-1 text-[10px] hover:border-accent hover:text-accent-ink dark:hover:text-accent"
          >
            Send
          </button>
        </form>
      )}
    </div>
  );
}

function Thumb({
  direction,
  active,
  onClick,
}: {
  direction: "up" | "down";
  active: boolean;
  onClick: () => void;
}) {
  const label = direction === "up" ? "This was useful" : "This was wrong or useless";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className="rounded p-0.5 transition-colors"
      style={{ color: active ? "var(--accent)" : "var(--muted-faint)" }}
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill={active ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.8"
        style={direction === "down" ? { transform: "rotate(180deg)" } : undefined}
        aria-hidden
      >
        <path d="M7 22V10l5-8a2.5 2.5 0 0 1 2.4 3.2L13.5 9H19a2 2 0 0 1 2 2.4l-1.6 8A2 2 0 0 1 17.4 21H7Z" />
      </svg>
    </button>
  );
}
