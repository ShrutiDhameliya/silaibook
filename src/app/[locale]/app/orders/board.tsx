import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { isGarment } from "@/lib/measurements/garments";
import { formatPaise } from "@/lib/money";
import type { BoardItem } from "@/lib/orders/data";
import { STATUSES, dateOnly } from "@/lib/orders/status";
import { statusActions } from "@/lib/orders/transitions";
import { cn } from "@/lib/utils";
import { StatusActions } from "./status-actions";

// Columns per status. On a phone the columns scroll sideways with snapping.
// Items carry no amounts or phones; `owner.balancePaise` exists only for the owner.
export async function Board({ items, today }: { items: BoardItem[]; today: string }) {
  const t = await getTranslations("Board");
  const s = await getTranslations("Status");
  const g = await getTranslations("Garments");
  const o = await getTranslations("Orders");
  const format = await getFormatter();
  const locale = await getLocale();

  return (
    <div className="-mx-3 overflow-x-auto px-3 pb-2 sm:mx-0 sm:px-0" role="region" aria-label={t("label")} tabIndex={0}>
      <p className="mb-2 text-sm text-muted-foreground sm:hidden">{t("swipeHint")}</p>
      <div className="flex snap-x snap-mandatory gap-3">
        {STATUSES.map((status) => {
          const col = items.filter((i) => i.status === status);
          return (
            <section key={status} className="w-[85vw] max-w-xs shrink-0 snap-start rounded-xl border bg-muted/40 p-2 sm:w-72" aria-labelledby={`col-${status}`}>
              <h2 id={`col-${status}`} className="flex items-center justify-between px-1 pb-2 text-base font-semibold">
                {s(status)} <span className="text-sm font-normal text-muted-foreground">{col.length}</span>
              </h2>
              {col.length === 0 ? (
                <p className="px-1 pb-2 text-sm text-muted-foreground">{t("emptyColumn")}</p>
              ) : (
                <ul className="space-y-2">
                  {col.map((i) => {
                    const late = i.dueDate < today && i.status !== "delivered";
                    const balance = i.owner?.balancePaise;
                    return (
                      <li key={i.id} className="space-y-2 rounded-lg border bg-card p-2">
                        <Link href={`/app/orders/${i.id}`} className="flex min-h-11 items-center gap-2">
                          {i.thumbUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element -- signed URL; next/image would cache private photos
                            <img src={i.thumbUrl} alt="" className="size-10 shrink-0 rounded object-cover" loading="lazy" />
                          ) : (
                            <span className="size-10 shrink-0 rounded bg-muted" aria-hidden />
                          )}
                          <span className="min-w-0">
                            <span className="block truncate font-medium">
                              #{i.number} · {i.customerName}
                            </span>
                            <span className={cn("block text-xs text-muted-foreground", late && "font-medium text-destructive")}>
                              {isGarment(i.garment) ? g(i.garment) : i.garment} ·{" "}
                              {late ? o("overdue") : o("dueOn", { date: format.dateTime(dateOnly(i.dueDate), { dateStyle: "medium" }) })}
                            </span>
                          </span>
                        </Link>
                        {balance ? <p className="text-xs font-medium text-wine">{t("balanceDue", { amount: formatPaise(balance, locale) })}</p> : null}
                        <StatusActions
                          orderId={i.id}
                          status={i.status}
                          actions={statusActions(i.status, i.currentVersionConfirmed)}
                          designVersion={i.designVersion}
                          balanceText={balance ? formatPaise(balance, locale) : null}
                          compact
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
