import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getSession } from "@/lib/auth/session";
import { db, schema } from "@/lib/db/client";
import LearnClient from "./LearnClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Learn · Waqt" };

export default async function LearnPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string }>;
}) {
  const session = await getSession();
  if (!session) {
    redirect("/api/auth/logout");
    return;
  }

  // Fetch the user's madhab to pass to the client.
  // Wrapped in try/catch so Neon cold-starts don't crash the page.
  let settings: { madhab: string | null } | undefined;
  let madhabLoadFailed = false;
  try {
    [settings] = await db
      .select({ madhab: schema.prayerSettings.madhab })
      .from(schema.prayerSettings)
      .where(eq(schema.prayerSettings.userId, session.userId))
      .limit(1);
  } catch {
    // DB error — surface it; don't silently assume a madhab
    madhabLoadFailed = true;
  }

  const madhab = (settings?.madhab === "standard" ? "standard" : "hanafi") as
    | "standard"
    | "hanafi";

  const { section } = await searchParams;
  return <LearnClient madhab={madhab} madhabLoadFailed={madhabLoadFailed} initialSection={section || null} />;
}
