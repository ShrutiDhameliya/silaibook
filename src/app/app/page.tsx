import type { Metadata } from "next";
import { io } from "next/cache";
import { requireMembership } from "@/lib/auth";

export const metadata: Metadata = { title: "Today" };

// Phase 1 placeholder. The real dashboard is Phase 6.
export default async function TodayPage() {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  const cards = [
    { title: "Today's deliveries", empty: "No deliveries due today." },
    { title: "Trials", empty: "No trials today." },
    { title: "Bookings", empty: "No bookings today." },
    ...(m.role === "owner" ? [{ title: "Pending money", empty: "No pending payments." }] : []),
  ];
  return (
    <div className="space-y-4">
      <h1 className="text-2xl">Today</h1>
      <div className="grid gap-3 sm:grid-cols-2">
        {cards.map((c) => (
          <section key={c.title} className="rounded-xl border bg-card p-4">
            <h2 className="text-base font-semibold">{c.title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{c.empty}</p>
          </section>
        ))}
      </div>
    </div>
  );
}