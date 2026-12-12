import { getSession } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { db, schema } from "@/lib/db/client";
import { eq } from "drizzle-orm";
import { todayInTimezone } from "@/lib/prayer/checkin";
import ListViewClient from "./ListViewClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "List · Waqt" };

export default async function ListPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/api/auth/logout");

  // Get user's timezone — wrap in try/catch to survive DB errors
  let userTimezone = "UTC";
  try {
    const [settings] = await db
      .select({ timezone: schema.prayerSettings.timezone })
      .from(schema.prayerSettings)
      .where(eq(schema.prayerSettings.userId, session.userId))
      .limit(1);
    if (settings?.timezone) {
      try {
        new Date().toLocaleString("en-US", { timeZone: settings.timezone });
        userTimezone = settings.timezone;
      } catch {
        // Invalid timezone — fall back to UTC
      }
    }
  } catch {
    // DB error — fall back to UTC
  }

  const today = todayInTimezone(userTimezone);

  const { week } = await searchParams;
  const parsedWeek = Number.parseInt(week ?? "0", 10);
  const initialWeek = Number.isFinite(parsedWeek) ? parsedWeek : 0;

  return <ListViewClient today={today} initialWeek={initialWeek} />;
}
