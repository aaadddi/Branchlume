"use client";

import { useEffect, useState } from "react";

const AUDIENCES = ["product managers", "engineering leads", "developers", "OSS maintainers", "anyone using git"];
const ROTATE_MS = 2200;

/** The hero's "Built for ___" chip — cycles through audiences, paused for prefers-reduced-motion. */
export function RotatingAudience() {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setIndex((i) => (i + 1) % AUDIENCES.length), ROTATE_MS);
    return () => clearInterval(id);
  }, []);

  return (
    <span className="relative inline-block h-11 min-w-[230px] text-left align-middle">
      {AUDIENCES.map((label, i) => (
        <span
          key={label}
          className={`absolute left-0 top-0 flex h-11 items-center whitespace-nowrap rounded-full bg-[#FF5C28] px-[18px] font-bold text-white shadow-[0_10px_24px_-10px_rgba(255,92,40,0.6)] transition-all duration-300 ${
            i === index ? "translate-y-0 scale-100 opacity-100" : "translate-y-[10px] scale-[0.96] opacity-0"
          }`}
        >
          {label}
        </span>
      ))}
    </span>
  );
}
