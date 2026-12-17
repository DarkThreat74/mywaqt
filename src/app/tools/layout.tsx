import SiteHeader from "./site-header";

export const metadata = {
  title: "Tools · Waqt",
  description: "Small standalone instruments from the Waqt desk — Qur'an games and companions. Free, no account needed, each one installable.",
};

export default function ToolsLayout({ children }: { children: React.ReactNode }) {
  return (
    // data-app-root opts this tree into the sketchbook skin's .sk-* classes —
    // without it the catalog's sk-card/sk-title styling silently no-ops.
    <div data-app-root className="min-h-dvh" style={{ backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}>
      <SiteHeader />
      {children}
    </div>
  );
}
