import ToolsCatalog from "./tools-catalog";
import { TOOLS } from "@/lib/tools/registry";

export const metadata = {
  title: "Tools · Waqt",
  description: "Small standalone instruments from the Waqt desk — Qur'an games and companions. Free, no account needed, each one installable as its own app.",
};

export default function ToolsPage() {
  return (
    <main className="mx-auto w-full max-w-3xl pb-20">
      {/* Masthead — same hand as the paper landing */}
      <div className="px-4 pt-14 pb-10 text-center sm:px-8">
        <p className="text-xs font-semibold uppercase tracking-[0.2em]" style={{ color: "var(--color-accent)" }}>
          Arsenal // instruments
        </p>
        <h1 className="sk-title mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">Tools</h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
          Small instruments from the Waqt desk. Each one opens on its own and can be installed
          as a separate app — no account needed, free forever.
        </p>
        <p className="mt-3 text-xs font-semibold uppercase tracking-[0.15em]" style={{ color: "var(--color-ink-muted)" }}>
          {TOOLS.filter((t) => t.status !== "soon").length} live · {TOOLS.filter((t) => t.status === "soon").length} on the bench
        </p>
      </div>
      <ToolsCatalog />
    </main>
  );
}
