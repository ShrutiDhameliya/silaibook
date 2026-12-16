import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";
import { getFormatter, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { linkButtonClass } from "@/components/form-styles";
import { requireMembership } from "@/lib/auth";
import { isGarment } from "@/lib/measurements/garments";
import { ORDER_LIST_LIMIT, listOrders } from "@/lib/orders/data";
import { ORDER_DUE_FILTERS, type DueFilter } from "@/lib/orders/schema";
import { dateOnly, isStatus, todayInIndia } from "@/lib/orders/status";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { ListSkeleton } from "../customers/skeletons";
import { OrderFilters } from "./filters";
import { StatusBadge } from "./status-badge";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Orders");
  return { title: t("title") };
}

type SP = PageProps<"/[locale]/app/orders">["searchParams"];

export default async function OrdersPage({ searchParams }: PageProps<"/[locale]/app/orders">) {
  const t = await getTranslations("Orders");
  return (
    <div className="space-y-4">
      <h1 className="text-2xl">{t("title")}</h1>
      <Suspense fallback={<ListSkeleton />}>
        <OrderList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

async function OrderList({ searchParams }: { searchParams: SP }) {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  const sp = await searchParams;
  const q = str(sp.q).slice(0, 100);
  const status = isStatus(str(sp.status)) ? (str(sp.status) as never) : null;
  const due = (ORDER_DUE_FILTERS as readonly string[]).includes(str(sp.due)) ? (str(sp.due) as DueFilter) : null;
  const garment = isGarment(str(sp.garment)) ? (str(sp.garment) as never) : null;
  const today = todayInIndia(new Date());
  const orders = await listOrders(await createClient(), m, { q, status, due, garment, today });
  const t = await getTranslations("Orders");
  const g = await getTranslations("Garments");
  const format = await getFormatter();
  const owner = can(m.role, "order.create");
  const filtered = !!(q || status || due || garment);

  return (
    <>
      {owner && (
        <Link href="/app/orders/new" className={cn(linkButtonClass, "w-full bg-primary text-primary-foreground hover:bg-primary/80 sm:w-auto")}>
          + {t("new")}
        </Link>
      )}
      <OrderFilters initial={{ q, status: status ?? "", due: due ?? "", garment: garment ?? "" }} />

      {orders.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card p-6 text-center">
          {filtered ? (
            <p>{t("noResults")}</p>
          ) : (
            <>
              <p className="font-medium">{t("empty")}</p>
              <p className="mt-1 text-sm text-muted-foreground">{owner ? t("emptyOwner") : t("emptyStaff")}</p>
            </>
          )}
        </div>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {orders.map((o) => {
            const late = o.dueDate < today && o.status !== "delivered";
            return (
              <li key={o.id}>
                <Link href={`/app/orders/${o.id}`} className="flex min-h-16 items-center gap-3 px-3 py-2 hover:bg-muted">
                  {o.thumbUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- signed URL; next/image would cache private photos
                    <img src={o.thumbUrl} alt="" className="size-12 shrink-0 rounded-lg object-cover" loading="lazy" />
                  ) : (
                    <span className="size-12 shrink-0 rounded-lg bg-muted" aria-hidden />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{o.customerName}</span>
                    <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                      <span>{isGarment(o.garment) ? g(o.garment) : o.garment}</span>
                      <span className={cn(late && "font-medium text-destructive")}>
                        {late ? t("overdue") : t("dueOn", { date: format.dateTime(dateOnly(o.dueDate), { dateStyle: "medium" }) })}
                      </span>
                    </span>
                  </span>
                  <StatusBadge status={o.status} />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {orders.length >= ORDER_LIST_LIMIT && <p className="text-sm text-muted-foreground">{t("limitNote", { count: ORDER_LIST_LIMIT })}</p>}
    </>
  );
}
