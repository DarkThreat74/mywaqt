import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

// Homework is now a tab inside the unified Goals page.
// Redirect old links to the homework tab inside the unified planner.
export default function HomeworkPage() {
  redirect("/goals?tab=homework");
}
