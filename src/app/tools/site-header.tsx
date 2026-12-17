"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * Marketing header for the public tools catalog only. On tool detail pages
 * the ToolShell bar already carries navigation — stacking this above it
 * produced a double banner that squished the app (worst on quran-tester).
 */
export default function SiteHeader() {
  const pathname = usePathname();
  if (pathname !== "/tools") return null;
  return (
    <header
      className="sticky top-0 z-40 flex items-center justify-between border-b px-4 py-3 sm:px-8"
      style={{ borderColor: "var(--color-paper-3)", backgroundColor: "color-mix(in oklab, var(--color-paper) 92%, transparent)", backdropFilter: "blur(8px)" }}
    >
      <div className="flex items-baseline gap-2">
        <Link href="/" className="flex items-baseline gap-2">
          <span className="font-semibold tracking-tight" style={{ color: "var(--color-ink)" }}>Waqt</span>
          <span style={{ fontFamily: "var(--font-arabic)", color: "var(--color-accent)" }}>وقت</span>
        </Link>
        <Link href="/tools" className="text-xs" style={{ color: "var(--color-ink-muted)" }}>/ tools</Link>
      </div>
      <nav className="flex items-center gap-4 text-sm">
        <Link href="/login" style={{ color: "var(--color-ink-muted)" }}>Log in</Link>
        <Link
          href="/signup"
          className="rounded-md px-3.5 py-2 text-sm font-semibold"
          style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)", boxShadow: "2px 3px 0 var(--color-paper-3)" }}
        >
          Get started
        </Link>
      </nav>
    </header>
  );
}
