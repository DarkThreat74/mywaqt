import Link from "next/link";
import { TOOLS } from "@/lib/tools/registry";

export const metadata = {
  title: "Tools · Waqt",
  description: "Small standalone instruments from the Waqt desk — Qur'an games and companions. Free, no account needed, each one installable as its own app.",
};

function Doodle({ paths, size = 26 }: { paths: string[]; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths.map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

export default function ToolsPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-20 sm:px-8">
      {/* Masthead — same hand as the paper landing */}
      <div className="pt-14 pb-10 text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.2em]" style={{ color: "var(--color-accent)" }}>
          Arsenal // instruments
        </p>
        <h1 className="sk-title mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">Tools</h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
          Small instruments from the Waqt desk. Each one opens on its own and can be installed
          as a separate app — no account needed, free forever.
        </p>
        <p className="mt-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>
          All {TOOLS.length} · Qur&apos;an {TOOLS.filter((t) => t.category === "quran").length}
        </p>
      </div>

      {/* Catalog — index cards on the desk */}
      <div className="grid gap-5 sm:grid-cols-2">
        {TOOLS.map((t, i) => (
          <Link
            key={t.slug}
            href={`/tools/${t.slug}`}
            className="sk-card group relative block rounded-md border p-5 pt-6 transition-transform duration-200"
            style={{
              borderColor: "var(--color-paper-3)",
              backgroundColor: "var(--color-paper-2)",
              rotate: `${i % 2 === 0 ? -0.8 : 0.7}deg`,
            }}
          >
            {/* tape */}
            <span
              aria-hidden="true"
              className="absolute -top-2.5 left-1/2 h-5 w-16 -translate-x-1/2"
              style={{ backgroundColor: "var(--color-paper-3)", opacity: 0.75, transform: "translateX(-50%) rotate(-3deg)" }}
            />
            <div className="flex items-start justify-between gap-3">
              <span className="text-[10px] font-bold uppercase tracking-[0.15em]" style={{ color: "var(--color-ink-muted)" }}>
                {t.no} <span style={{ color: t.status === "online" ? "var(--color-accent)" : "var(--color-warmth)" }}>{t.status}</span>
              </span>
              <span style={{ color: "var(--color-accent)" }}><Doodle paths={t.doodle} /></span>
            </div>
            <h2 className="mt-2 text-lg font-semibold tracking-tight" style={{ color: "var(--color-ink)" }}>
              {t.name} <span className="ml-1 text-base font-normal" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-ink-muted)" }}>{t.arabic}</span>
            </h2>
            <p className="mt-1 text-sm leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>{t.tagline}</p>
            <p className="mt-3 text-xs font-semibold uppercase tracking-[0.12em] transition-colors group-hover:underline" style={{ color: "var(--color-accent)" }}>
              Launch →
            </p>
          </Link>
        ))}
      </div>

      {/* Account strip */}
      <div
        className="mt-14 rounded-md border p-6 text-center"
        style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}
      >
        <p className="text-sm" style={{ color: "var(--color-ink-soft)" }}>
          These are the free instruments. The desk itself — prayer check-ins, ranked play,
          1v1 matches, streaks that follow you — needs an account.
        </p>
        <Link
          href="/signup"
          className="mt-4 inline-block rounded-md px-5 py-2.5 text-sm font-semibold"
          style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)", boxShadow: "2px 3px 0 var(--color-paper-3)" }}
        >
          Make an account
        </Link>
      </div>
    </main>
  );
}
