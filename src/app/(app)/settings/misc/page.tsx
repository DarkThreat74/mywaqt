import MiscClient from "./MiscClient";

export const dynamic = "force-dynamic";

const TABS = new Set(["look", "planner", "cards", "downloads", "personal", "guard"]);

export default async function MiscSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  const initialTab = TABS.has(tab ?? "") ? (tab as "look" | "planner" | "cards" | "downloads" | "personal" | "guard") : "look";
  return <MiscClient initialTab={initialTab} />;
}
