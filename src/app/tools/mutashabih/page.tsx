import { Suspense } from "react";
import ToolShell from "../tool-shell";
import MutashabihClient from "../../(app)/mutashabihat/MutashabihClient";
import { getTool } from "@/lib/tools/registry";

const tool = getTool("mutashabih")!;

export const metadata = {
  title: "Mutashabih — Waqt Tools",
  description: tool.tagline,
  manifest: "/tools/mutashabih/manifest.webmanifest",
};

export default function MutashabihToolPage() {
  return (
    <ToolShell tool={tool}>
      <Suspense>
        <MutashabihClient variant="public" />
      </Suspense>
    </ToolShell>
  );
}
