import Link from "next/link";

function currentYear(): number {
  return new Date().getFullYear();
}

export function Footer() {
  return (
    <footer className="mt-auto border-t border-border px-4 py-6 sm:px-6">
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 text-xs text-muted-faint 2xl:max-w-[1700px]">
        <span>&copy; {currentYear()} Branchlume</span>
        <Link href="/security" className="text-muted hover:text-foreground">
          Security &amp; data
        </Link>
      </div>
    </footer>
  );
}
