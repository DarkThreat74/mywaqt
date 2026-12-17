import ToolShell from "../tool-shell";
import { getTool } from "@/lib/tools/registry";

const tool = getTool("sirat")!;

export const metadata = {
  title: "Sirat — Waqt Tools",
  description: tool.tagline,
  manifest: "/tools/sirat/manifest.webmanifest",
};

export default function SiratToolPage() {
  return (
    <ToolShell tool={tool}>
      {/* Sirat is a self-contained app under /myapps — embed it, same as
          /sirat does inside the app shell. Its own "← Waqt" button breaks
          out of the frame via top.location. */}
      <div className="mx-auto w-full max-w-5xl px-3 pb-4 sm:px-6" style={{ height: "calc(100dvh - 190px)" }}>
        <iframe
          src="/myapps/sirat/index.html?theme=light"
          title="Sirat — halal places map"
          className="h-full w-full rounded-2xl border"
          style={{ borderColor: "var(--color-paper-3)" }}
          allow="geolocation"
        />
      </div>
    </ToolShell>
  );
}
