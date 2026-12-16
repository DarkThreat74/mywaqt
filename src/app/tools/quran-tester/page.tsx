import { Suspense } from "react";
import ToolShell from "../tool-shell";
import QuranTesterClient from "@/features/quran-tester/QuranTesterClient";
import { getTool } from "@/lib/tools/registry";

const tool = getTool("quran-tester")!;

export const metadata = {
  title: "Quran Tester — Waqt Tools",
  description: tool.tagline,
  manifest: "/tools/quran-tester/manifest.webmanifest",
};

export default function QuranTesterToolPage() {
  return (
    <ToolShell tool={tool}>
      {tool.setup && (
        <p className="mx-auto mt-2 max-w-lg px-4 text-center text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
          {tool.setup}
        </p>
      )}
      <Suspense>
        <QuranTesterClient />
      </Suspense>
    </ToolShell>
  );
}
