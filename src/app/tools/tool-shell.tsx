"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Download, ChevronLeft } from "lucide-react";
import type { ToolDef } from "@/lib/tools/registry";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}

let pendingPrompt: BeforeInstallPromptEvent | null = null;

export default function ToolShell({ tool, children }: { tool: ToolDef; children: React.ReactNode }) {
  const [installEvt, setInstallEvt] = useState<BeforeInstallPromptEvent | null>(pendingPrompt);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      pendingPrompt = e as BeforeInstallPromptEvent;
      setInstallEvt(pendingPrompt);
    };
    const onInstalled = () => { setInstalled(true); setInstallEvt(null); pendingPrompt = null; };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function install() {
    if (!installEvt) return;
    await installEvt.prompt();
    const { outcome } = await installEvt.userChoice;
    if (outcome === "accepted") { setInstalled(true); setInstallEvt(null); pendingPrompt = null; }
  }

  return (
    <div>
      {/* Tool bar — name, what it is, install */}
      <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-4 pt-5 sm:px-8">
        <div className="flex items-center gap-3 min-w-0">
          <Link href="/" className="flex items-baseline gap-1.5" aria-label="Waqt home">
            <span className="text-sm font-semibold tracking-tight" style={{ color: "var(--color-ink)" }}>Waqt</span>
            <span className="text-sm" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-accent)" }}>وقت</span>
          </Link>
          <Link href="/tools" className="flex items-center gap-1 text-xs font-medium" style={{ color: "var(--color-ink-muted)" }} aria-label="Back to tools">
            <ChevronLeft className="h-3.5 w-3.5" /> tools
          </Link>
          <span className="text-xs font-bold uppercase tracking-[0.15em]" style={{ color: "var(--color-ink-muted)" }}>{tool.no}</span>
        </div>
        {installed ? (
          <span className="text-xs font-semibold" style={{ color: "var(--color-accent)" }}>Installed ✓</span>
        ) : installEvt ? (
          <button
            onClick={install}
            className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold"
            style={{ border: "1px dashed var(--color-ink-muted)", color: "var(--color-ink)" }}
          >
            <Download className="h-3.5 w-3.5" /> Install app
          </button>
        ) : (
          // iOS/Safari never fires beforeinstallprompt — without this hint the
          // tool is installable but nobody can tell how.
          <span className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
            installable — browser menu → Add to Home Screen
          </span>
        )}
      </div>
      {children}
    </div>
  );
}
