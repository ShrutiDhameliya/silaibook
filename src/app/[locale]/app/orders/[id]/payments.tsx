import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { formatPaise } from "@/lib/money";
import type { OrderView } from "@/lib/orders/data";
import { cn } from "@/lib/utils";
import { RecordPayment } from "./record-payment";
import { VoidPayment } from "./void-payment";

// Owner only: the page renders this only when order.owner exists.
export async function Payments({ orderId, status, owner }: { orderId: string; status: string; owner: NonNullable<OrderView["owner"]> }) {
  const t = await getTranslations("Payments");
  const o = await getTranslations("Orders");
  const format = await getFormatter();
  const locale = await getLocale();
  const money = (p: number | null) => (p === null ? "—" : formatPaise(p, locale));
  const when = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const balance = owner.balancePaise ?? 0;

  return (
    <div className="space-y-4">
      {status === "delivered" && balance > 0 && (
        <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm font-medium text-destructive">{t("deliveredBalanceDue", { amount: money(balance) })}</p>
      )}
      <dl className="grid grid-cols-3 gap-2 text-center">
        <div><dt className="text-sm text-muted-foreground">{t("total")}</dt><dd className="font-medium tabular-nums">{money(owner.totalPaise)}</dd></div>
        <div><dt className="text-sm text-muted-foreground">{t("paid")}</dt><dd className="font-medium tabular-nums">{money(owner.paidPaise)}</dd></div>
        <div><dt className="text-sm text-muted-foreground">{t("balance")}</dt><dd className="font-medium tabular-nums text-wine">{money(owner.balancePaise)}</dd></div>
      </dl>
      {owner.overpaidPaise > 0 && <p className="rounded-lg bg-gold/15 p-3 text-sm">{t("overpaid", { amount: money(owner.overpaidPaise) })}</p>}

      {owner.payments.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noPayments")}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {owner.payments.map((p) => {
            const summary = `${money(p.amountPaise)} · ${o(`methods.${p.method}`)} · ${when(p.receivedAt)}`;
            return (
              <li key={p.id} className={cn("flex flex-wrap items-center justify-between gap-2 px-3 py-2", p.voidedAt && "text-muted-foreground")}>
                <div className="min-w-0">
                  <p className={cn("font-medium tabular-nums", p.voidedAt && "line-through")}>
                    {money(p.amountPaise)} <span className="text-sm font-normal">· {t(`kind.${p.kind}`)} · {o(`methods.${p.method}`)}</span>
                  </p>
                  <p className="text-xs">
                    {when(p.receivedAt)}
                    {p.voidedAt && <> · {t("voidedAt", { date: when(p.voidedAt) })}</>}
                  </p>
                </div>
                {!p.voidedAt && <VoidPayment paymentId={p.id} summary={summary} />}
              </li>
            );
          })}
        </ul>
      )}
      {owner.totalPaise !== null && <RecordPayment orderId={orderId} balancePaise={balance} balanceText={money(balance)} />}
    </div>
  );
}
