import { Suspense } from "react";
import ToolShell from "../tool-shell";
import QuranChallengeClient from "../../(app)/quran/QuranChallengeClient";
import { getTool } from "@/lib/tools/registry";

const tool = getTool("ayatrace")!;

export const metadata = {
  title: "AyaTrace — Waqt Tools",
  description: tool.tagline,
  manifest: "/tools/ayatrace/manifest.webmanifest",
};

export default function AyaTraceToolPage() {
  return (
    <ToolShell tool={tool}>
      <Suspense>
        <QuranChallengeClient variant="public" />
      </Suspense>
    </ToolShell>
  );
}
