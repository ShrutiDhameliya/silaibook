import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";
import { getFormatter, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { linkButtonClass } from "@/components/form-styles";
import { requireMembership } from "@/lib/auth";
import { CALENDAR_DAYS, loadCalendar } from "@/lib/calendar/data";
import { isIsoDate, weekStart } from "@/lib/calendar/days";
import { isGarment } from "@/lib/measurements/garments";
import { addDays, dateOnly, todayInIndia } from "@/lib/orders/status";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { ListSkeleton } from "../customers/skeletons";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Calendar");
  return { title: t("title") };
}

type Props = PageProps<"/[locale]/app/calendar">;

export default async function CalendarPage({ searchParams }: Props) {
  const t = await getTranslations("Calendar");
  return (
    <div className="space-y-4">
      <h1 className="text-2xl">{t("title")}</h1>
      <p className="text-sm text-muted-foreground">{t("intro")}</p>
      <Suspense fallback={<ListSkeleton />}>
        <CalendarView searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function CalendarView({ searchParams }: Pick<Props, "searchParams">) {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  const today = todayInIndia(new Date());
  const sp = await searchParams;
  const from = weekStart(isIsoDate(sp.from) ? (sp.from as string) : today);
  const { days, overdue, capacity } = await loadCalendar(await createClient(), m, { from, today });
  const t = await getTranslations("Calendar");
  const o = await getTranslations("Orders");
  const g = await getTranslations("Garments");
  const s = await getTranslations("Status");
  const format = await getFormatter();
  const dayLabel = (d: string) => format.dateTime(dateOnly(d), { weekday: "short", day: "numeric", month: "short" });
  const garment = (x: string) => (isGarment(x) ? g(x) : x);

  return (
    <div className="space-y-4">
      <nav className="flex flex-wrap gap-2" aria-label={t("title")}>
        <Link href={{ pathname: "/app/calendar", query: { from: addDays(from, -CALENDAR_DAYS) } }} className={cn(linkButtonClass, "border bg-card hover:bg-muted")}>← {t("prev")}</Link>
        <Link href="/app/calendar" className={cn(linkButtonClass, "border bg-card hover:bg-muted")}>{t("thisWeek")}</Link>
        <Link href={{ pathname: "/app/calendar", query: { from: addDays(from, CALENDAR_DAYS) } }} className={cn(linkButtonClass, "border bg-card hover:bg-muted")}>{t("next")} →</Link>
      </nav>

      {overdue.length > 0 && (
        <section className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3">
          <h2 className="text-base font-semibold text-destructive">{t("overdue")} · {overdue.length}</h2>
          <p className="text-sm text-muted-foreground">{t("overdueHint")}</p>
          <ul className="divide-y rounded-lg border bg-card">
            {overdue.map((i) => (
              <li key={i.id}>
                <Link href={`/app/orders/${i.id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 px-3 py-2 text-sm hover:bg-muted">
                  <span>#{i.number} · {i.customerName} · {garment(i.garment)}</span>
                  <span className="text-destructive">{o("dueOn", { date: format.dateTime(dateOnly(i.dueDate), { dateStyle: "medium" }) })}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-7">
        {days.map((d) => {
          const isToday = d.date === today;
          const past = d.date < today;
          const pct = Math.min(100, Math.round((d.deliveries.length / Math.max(1, capacity)) * 100));
          const empty = d.deliveries.length === 0 && d.trials.length === 0;
          return (
            <li
              key={d.date}
              className={cn("rounded-lg border bg-card p-2", isToday && "border-primary ring-2 ring-primary/30", past && "opacity-70", empty && "max-sm:py-1")}
              aria-current={isToday ? "date" : undefined}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className={cn("text-sm font-medium", isToday && "text-wine")}>
                  {dayLabel(d.date)}
                  {isToday && <span className="ml-1 text-xs">· {t("today")}</span>}
                </span>
                {d.deliveries.length > 0 && (
                  <span className={cn("text-xs tabular-nums", d.over ? "font-semibold text-wine" : "text-muted-foreground")}>
                    {t("capacity", { count: d.deliveries.length, capacity })}
                  </span>
                )}
              </div>
              {d.deliveries.length > 0 && (
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                  <div className={cn("h-full", d.over ? "bg-wine" : d.full ? "bg-gold" : "bg-primary/60")} style={{ width: `${pct}%` }} />
                </div>
              )}
              {d.over && <p className="mt-1 text-xs font-semibold text-wine">{t("overCapacity")}</p>}
              {empty ? (
                <p className="text-xs text-muted-foreground sm:mt-1">{t("dayEmpty")}</p>
              ) : (
                <div className="mt-1 space-y-1">
                  {d.deliveries.length > 0 && (
                    <details open={d.deliveries.length <= 3}>
                      <summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium">{t("deliveries")} · {d.deliveries.length}</summary>
                      <ul className="space-y-0.5">
                        {d.deliveries.map((i) => (
                          <li key={i.id}>
                            <Link href={`/app/orders/${i.id}`} className="flex min-h-11 items-center rounded px-1 text-xs hover:bg-muted">
                              #{i.number} {i.customerName} · {garment(i.garment)} · {s(i.status as never)}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {d.trials.length > 0 && (
                    <details open={d.trials.length <= 3}>
                      <summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium text-gold">{t("trials")} · {d.trials.length}</summary>
                      <ul className="space-y-0.5">
                        {d.trials.map((i) => (
                          <li key={i.id}>
                            <Link href={`/app/orders/${i.id}`} className="flex min-h-11 items-center rounded px-1 text-xs hover:bg-muted">
                              #{i.number} {i.customerName} · {garment(i.garment)}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
