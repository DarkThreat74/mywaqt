import { redirect } from "next/navigation";
import PrayerDashboardClient from "./PrayerDashboardClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Prayer · Waqt" };

export default async function PrayerPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  // Friends moved to the Social app — keep old links working.
  if (tab === "friends") redirect("/social");
  const initialTab = tab === "stats" || tab === "qadaa" ? "stats" : "overview";
  return <PrayerDashboardClient initialTab={initialTab} />;
}
