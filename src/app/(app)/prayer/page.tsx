import PrayerDashboardClient from "./PrayerDashboardClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Prayer · Waqt" };

export default async function PrayerPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  const initialTab = tab === "friends" ? "friends" : tab === "stats" || tab === "qadaa" ? "stats" : "overview";
  return <PrayerDashboardClient initialTab={initialTab} />;
}
