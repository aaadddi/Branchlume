import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Branchlume",
  description: "Browse any public GitHub repo's commit and branch history as a zoomable timeline.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Theme is read from a cookie server-side (set by lib/theme.ts's
  // setTheme) instead of a pre-hydration client script, so the "dark" class
  // is correct on the very first server-rendered response — no flash, no
  // client/server divergence, no hydration-warning suppression needed. No
  // cookie yet (first-ever visit, or an explicit "light" pick) means no
  // class, i.e. light — this app's default theme (see globals.css).
  const theme = (await cookies()).get("theme")?.value;
  const themeClass = theme === "dark" ? "dark" : "";

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased ${themeClass}`}
    >
      {/* No Navbar/Footer here — the (marketing) and (app) route groups each
          provide their own shell (top navbar+footer vs. sidebar), since the
          two look nothing alike. See their respective layout.tsx files. */}
      <body className="min-h-full bg-background text-foreground">{children}</body>
    </html>
  );
}
