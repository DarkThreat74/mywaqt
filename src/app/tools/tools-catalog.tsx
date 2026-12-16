"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { TOOLS, type ToolDef } from "@/lib/tools/registry";

function Doodle({ paths, size = 26 }: { paths: string[]; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths.map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "quran", label: "Qur'an" },
  { id: "prayer", label: "Prayer" },
  { id: "life", label: "Life" },
] as const;

export default function ToolsCatalog() {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<(typeof CATEGORIES)[number]["id"]>("all");

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return TOOLS.filter((t) =>
      (cat === "all" || t.category === cat) &&
      (!needle || `${t.name} ${t.arabic} ${t.tagline} ${t.description} ${t.no}`.toLowerCase().includes(needle)),
    );
  }, [q, cat]);

  return (
    <>
      {/* Filter row — search + category chips */}
      <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 sm:px-8">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: "var(--color-ink-muted)" }} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search the desk — try 'recite', 'surah', 'ayah'…"
            className="w-full rounded-md border py-2.5 pl-10 pr-4 text-sm outline-none transition-colors"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)" }}
            aria-label="Search tools"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              onClick={() => setCat(c.id)}
              className="rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors"
              style={{
                borderColor: cat === c.id ? "var(--color-accent)" : "var(--color-paper-3)",
                backgroundColor: cat === c.id ? "color-mix(in oklab, var(--color-accent) 10%, var(--color-paper))" : "var(--color-paper-2)",
                color: cat === c.id ? "var(--color-accent)" : "var(--color-ink-muted)",
              }}
            >
              {c.label} {c.id === "all" ? TOOLS.length : TOOLS.filter((t) => t.category === c.id).length}
            </button>
          ))}
        </div>
      </div>

      {/* Catalog — index cards on the desk */}
      <div className="mx-auto mt-6 grid max-w-3xl gap-5 px-4 sm:grid-cols-2 sm:px-8">
        {visible.filter((t) => t.status !== "soon").map((t, i) => (
          <ToolCard key={t.slug} tool={t} tilt={i % 2 === 0 ? -0.8 : 0.7} />
        ))}
      </div>

      {/* The bench — tools being sharpened */}
      {visible.some((t) => t.status === "soon") && (
        <div className="mx-auto mt-10 max-w-3xl px-4 sm:px-8">
          <p className="flex items-center gap-3 text-[10px] font-bold uppercase tracking-[0.2em]" style={{ color: "var(--color-ink-muted)" }}>
            <span className="h-px flex-1" style={{ backgroundColor: "var(--color-paper-3)" }} />
            on the bench — being sharpened
            <span className="h-px flex-1" style={{ backgroundColor: "var(--color-paper-3)" }} />
          </p>
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            {visible.filter((t) => t.status === "soon").map((t, i) => (
              <ToolCard key={t.slug} tool={t} tilt={i % 2 === 0 ? 0.7 : -0.8} />
            ))}
          </div>
        </div>
      )}
      {visible.length === 0 && (
        <p className="mt-10 text-center text-sm" style={{ color: "var(--color-ink-muted)" }}>
          Nothing on the desk matches that — try another word.
        </p>
      )}

      {/* Account strip */}
      <div
        className="mx-auto mt-14 max-w-3xl rounded-md border p-6 text-center"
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
    </>
  );
}

function ToolCard({ tool: t, tilt }: { tool: ToolDef; tilt: number }) {
  const soon = t.status === "soon";
  const body = (
    <>
      {/* tape */}
      <span
        aria-hidden="true"
        className="absolute -top-2.5 left-1/2 h-5 w-16 -translate-x-1/2"
        style={{ backgroundColor: "var(--color-paper-3)", opacity: soon ? 0.4 : 0.75, transform: "translateX(-50%) rotate(-3deg)" }}
      />
      <div className="flex items-start justify-between gap-3">
        <span className="text-[10px] font-bold uppercase tracking-[0.15em]" style={{ color: "var(--color-ink-muted)" }}>
          {t.no} <span style={{ color: t.status === "online" ? "var(--color-accent)" : "var(--color-warmth)" }}>{t.status}</span>
        </span>
        <span style={{ color: soon ? "var(--color-ink-muted)" : "var(--color-accent)" }}><Doodle paths={t.doodle} /></span>
      </div>
      <h2 className="mt-2 text-lg font-semibold tracking-tight" style={{ color: "var(--color-ink)" }}>
        {t.name} <span className="ml-1 text-base font-normal" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-ink-muted)" }}>{t.arabic}</span>
      </h2>
      <p className="mt-1 text-sm leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>{t.description}</p>
      {t.setup && (
        <p className="mt-2 text-[11px] leading-snug" style={{ color: "var(--color-warmth)" }}>
          ⏱ {t.setup}
        </p>
      )}
      <p className="mt-3 text-xs font-semibold uppercase tracking-[0.12em] group-hover:underline" style={{ color: soon ? "var(--color-ink-muted)" : "var(--color-accent)" }}>
        {soon ? "in the works" : "Launch →"}
      </p>
    </>
  );
  const style: React.CSSProperties = {
    // rotate is its own CSS property — transition-transform doesn't animate it
    rotate: `${tilt}deg`,
    transition: "rotate 200ms ease",
    borderStyle: soon ? "dashed" : undefined,
    opacity: soon ? 0.72 : undefined,
  };
  const cls = `sk-card group relative block rounded-md border p-5 pt-6${soon ? "" : " hover:!rotate-0"}`;
  return soon ? (
    <div className={cls} style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", ...style }} aria-disabled="true">
      {body}
    </div>
  ) : (
    <Link href={`/tools/${t.slug}`} className={cls} style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", ...style }}>
      {body}
    </Link>
  );
}
