import type { Metadata } from "next";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { requireMembership } from "@/lib/auth";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Today");
  return { title: t("title") };
}

// Phase 1 placeholder. The real dashboard is Phase 6.
export default async function TodayPage() {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  const t = await getTranslations("Today");
  const cards = [
    { title: t("deliveries"), empty: t("deliveriesEmpty") },
    { title: t("trials"), empty: t("trialsEmpty") },
    { title: t("bookings"), empty: t("bookingsEmpty") },
    ...(m.role === "owner" ? [{ title: t("money"), empty: t("moneyEmpty") }] : []),
  ];
  return (
    <div className="space-y-4">
      <h1 className="text-2xl">{t("title")}</h1>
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
