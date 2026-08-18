"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export function NavLink({
  href,
  exact = false,
  className,
  activeClassName,
  title,
  children,
}: {
  href: string;
  /** Match only the exact path — otherwise also matches sub-routes (href + "/..."). */
  exact?: boolean;
  className?: string;
  activeClassName: string;
  title?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const isActive = exact ? pathname === href : pathname === href || pathname?.startsWith(`${href}/`);

  return (
    <Link href={href} title={title} className={`${className ?? ""} ${isActive ? activeClassName : ""}`}>
      {children}
    </Link>
  );
}
