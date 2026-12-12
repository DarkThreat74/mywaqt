import MiscClient from "./MiscClient";

export const dynamic = "force-dynamic";

const TABS = new Set(["planner", "cards", "downloads", "personal", "guard"]);

export default async function MiscSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  const initialTab = TABS.has(tab ?? "") ? (tab as "planner" | "cards" | "downloads" | "personal" | "guard") : "planner";
  return <MiscClient initialTab={initialTab} />;
}
