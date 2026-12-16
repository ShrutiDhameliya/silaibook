import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";
import { headers } from "next/headers";
import { getFormatter, getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { isGarment } from "@/lib/measurements/garments";
import { loadOrderForLink } from "@/lib/order-link/data";
import { getLocale } from "next-intl/server";
import { linkButtonClass } from "@/components/form-styles";
import { formatPaise } from "@/lib/money";
import { STATUSES, dateOnly } from "@/lib/orders/status";
import { cn } from "@/lib/utils";
import { StatusBadge } from "../../app/orders/status-badge";
import { RespondForm } from "./respond-form";

// Never indexed, never cached, no referrer (also set as headers by the proxy).
export const metadata: Metadata = {
  title: "SilaiBook",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default async function OrderLinkPage({ params }: PageProps<"/[locale]/o/[token]">) {
  const c = await getTranslations("Common");
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 p-4">
      <LanguageSwitcher className="self-end" />
      <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label={c("loading")} />}>
        <Content params={params} />
      </Suspense>
    </main>
  );
}

async function Content({ params }: { params: PageProps<"/[locale]/o/[token]">["params"] }) {
  await io(); // request time only: rate limit and database
  const { token } = await params;
  const order = await loadOrderForLink(token, await headers());
  const t = await getTranslations("OrderLink");

  // Wrong, expired and rate-limited links all look the same.
  if (!order) {
    return (
      <section className="rounded-xl border bg-card p-6 text-center">
        <h1 className="text-2xl text-wine">{t("invalidTitle")}</h1>
        <p className="mt-2 text-muted-foreground">{t("invalidBody")}</p>
      </section>
    );
  }

  const g = await getTranslations("Garments");
  const s = await getTranslations("Status");
  const format = await getFormatter();
  const locale = await getLocale();
  const when = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const garment = isGarment(order.garment) ? g(order.garment) : order.garment;

  return (
    <>
      <section className="space-y-2 rounded-xl border bg-card p-4">
        <p className="text-sm text-muted-foreground">{t("fromShop", { shop: order.shopName })}</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl">{garment}</h1>
          <StatusBadge status={order.status} />
        </div>
        <p className="text-sm text-muted-foreground">{t("dueDate", { date: format.dateTime(dateOnly(order.dueDate), { dateStyle: "medium" }) })}</p>
        <ol className="grid grid-cols-1 gap-1 pt-2 sm:grid-cols-7" aria-label={t("timeline")}>
          {STATUSES.map((st, i) => {
            const current = STATUSES.indexOf(order.status);
            return (
              <li
                key={st}
                aria-current={i === current ? "step" : undefined}
                className={cn(
                  "rounded-lg border px-2 py-1.5 text-sm",
                  i === current && "border-primary bg-primary text-primary-foreground",
                  i < current && "bg-accent",
                  i > current && "text-muted-foreground",
                )}
              >
                {i < current ? "✓ " : ""}
                {s(st)}
              </li>
            );
          })}
        </ol>
      </section>

      {order.payment && (
        <section className="space-y-3 rounded-xl border bg-card p-4">
          <h2 className="text-lg">{t("payTitle")}</h2>
          {order.payment.balancePaise <= 0 ? (
            <p className="rounded-lg bg-accent p-3">{t("paidInFull")}</p>
          ) : (
            <>
              <p className="text-lg font-medium tabular-nums">{t("balanceDue", { amount: formatPaise(order.payment.balancePaise, locale) })}</p>
              {order.payment.upiLink ? (
                <a href={order.payment.upiLink} className={cn(linkButtonClass, "w-full bg-primary text-primary-foreground hover:bg-primary/80 sm:w-auto")}>
                  {t("pay", { amount: formatPaise(order.payment.balancePaise, locale) })}
                </a>
              ) : (
                <p>{t("payAtShop", { amount: formatPaise(order.payment.balancePaise, locale) })}</p>
              )}
              <p className="text-sm text-muted-foreground">{t("payNote")}</p>
            </>
          )}
        </section>
      )}

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2 className="text-lg">{t("design")} · {t("version", { version: order.designVersion })}</h2>
        {order.photos.length > 0 && (
          <ul className="grid grid-cols-2 gap-2">
            {order.photos.map((p, i) => (
              <li key={p.src} className="overflow-hidden rounded-lg border bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element -- served by our media route; no next/image cache */}
                <img src={p.src} alt={t("photoAlt", { n: i + 1 })} className="aspect-square w-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
              </li>
            ))}
          </ul>
        )}
        {order.notes && (
          <div>
            <h3 className="text-sm font-medium text-muted-foreground">{t("notes")}</h3>
            <p className="whitespace-pre-wrap">{order.notes}</p>
          </div>
        )}

        {order.response?.response === "confirmed" ? (
          <p role="status" className="rounded-lg bg-accent p-3 text-sm">{t("confirmedAt", { date: when(order.response.at) })}</p>
        ) : order.response?.response === "change_requested" ? (
          <div role="status" className="rounded-lg bg-accent p-3 text-sm">
            <p>{t("changeRequestedAt", { date: when(order.response.at) })}</p>
            {order.response.note && <p className="mt-1 whitespace-pre-wrap font-medium">{order.response.note}</p>}
          </div>
        ) : (
          <div className="space-y-2">
            {order.designVersion > 1 && <p className="rounded-lg bg-gold/15 p-3 text-sm">{t("newVersion")}</p>}
            <p className="font-medium">{t("confirmPrompt")}</p>
            <RespondForm token={token} version={order.designVersion} />
          </div>
        )}
      </section>

      <section className="space-y-2 rounded-xl border bg-card p-4">
        <h2 className="text-lg">{t("timeline")}</h2>
        <ol className="space-y-1">
          {order.history.map((h, i) => (
            <li key={i} className="flex justify-between gap-2 text-sm">
              <span>{s(h.status)}</span>
              <span className="text-muted-foreground">{when(h.at)}</span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
