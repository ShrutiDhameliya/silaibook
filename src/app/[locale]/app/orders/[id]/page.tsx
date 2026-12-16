import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { linkButtonClass } from "@/components/form-styles";
import { requireMembership } from "@/lib/auth";
import { isGarment } from "@/lib/measurements/garments";
import { formatPaise } from "@/lib/money";
import { getOrder } from "@/lib/orders/data";
import { dateOnly, workStarted } from "@/lib/orders/status";
import { statusActions } from "@/lib/orders/transitions";
import { UUID_RE } from "@/lib/orders/upload-rules";
import { can } from "@/lib/permissions";
import { siteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { waLink } from "@/lib/whatsapp";
import { Values } from "../../customers/measurement-history";
import { DetailSkeleton } from "../../customers/skeletons";
import { StatusActions } from "../status-actions";
import { StatusBadge } from "../status-badge";
import { StatusTimeline } from "../status-timeline";
import { Payments } from "./payments";
import { ReadyMessage } from "./ready-message";
import { ShareLink } from "./share-link";
import { UpiBox } from "./upi-box";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Orders");
  return { title: t("title") };
}

type Props = PageProps<"/[locale]/app/orders/[id]">;

export default function OrderPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Detail params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Detail({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const order = await getOrder(await createClient(), m, id, { origin: siteUrl() });
  if (!order) notFound();
  const created = (await searchParams).created === "1";

  const t = await getTranslations("Orders");
  const p = await getTranslations("Payments");
  const u = await getTranslations("Upi");
  const g = await getTranslations("Garments");
  const format = await getFormatter();
  const locale = await getLocale();
  const when = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const garmentName = isGarment(order.garment) ? g(order.garment) : order.garment;
  const unconfirmedWork = workStarted(order.status) && !order.currentVersionConfirmed;
  const owner = order.owner;
  const balanceDue = owner?.balancePaise ?? 0;

  // Design link message in the shop's language (owner only).
  let share: { waHref: string; linkUrl: string } | null = null;
  if (owner?.linkUrl && can(m.role, "order.share")) {
    const wt = await getTranslations({ locale: owner.shopLocale, namespace: "WhatsApp" });
    const wg = await getTranslations({ locale: owner.shopLocale, namespace: "Garments" });
    const text = wt("designLink", { shop: m.boutique.name, garment: isGarment(order.garment) ? wg(order.garment) : order.garment, link: owner.linkUrl });
    share = { waHref: waLink(owner.phone, text), linkUrl: owner.linkUrl };
  }

  return (
    <div className="space-y-5">
      <Link href="/app/orders" className={cn(linkButtonClass, "-ml-2 px-2 hover:bg-muted")}>← {t("backToList")}</Link>

      {created && <p role="status" className="rounded-lg bg-accent p-3 text-sm">{t("createdBanner")}</p>}

      <section className="space-y-2 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl">
            <span className="text-muted-foreground">#{order.number}</span> {garmentName}
          </h1>
          <div className="flex flex-wrap gap-1">
            <StatusBadge status={order.status} />
            {owner && order.status === "delivered" && balanceDue > 0 && (
              <span className="inline-flex min-h-6 items-center rounded-full bg-destructive px-2.5 text-xs font-medium text-white">{p("deliveredBalanceDue", { amount: formatPaise(balanceDue, locale) })}</span>
            )}
          </div>
        </div>
        <p>
          <Link href={`/app/customers/${order.customer.id}`} className="font-medium underline underline-offset-4">{order.customer.name}</Link>
        </p>
        <p className="text-sm text-muted-foreground">
          {t("dueOn", { date: format.dateTime(dateOnly(order.dueDate), { dateStyle: "medium" }) })}
          {order.trialDate && <> · {t("trialOn", { date: format.dateTime(dateOnly(order.trialDate), { dateStyle: "medium" }) })}</>}
        </p>
        {can(m.role, "order.edit") && (
          <Link href={`/app/orders/${order.id}/edit`} className={cn(linkButtonClass, "border bg-background hover:bg-muted")}>{t("edit")}</Link>
        )}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2 className="text-lg">{t("statusTitle")}</h2>
        {can(m.role, "order.updateStatus") && (
          <StatusActions
            orderId={order.id}
            status={order.status}
            actions={statusActions(order.status, order.currentVersionConfirmed)}
            designVersion={order.designVersion}
            balanceText={owner && balanceDue > 0 ? formatPaise(balanceDue, locale) : null}
          />
        )}
        <StatusTimeline status={order.status} timeline={order.timeline} />
      </section>

      {owner && order.status === "ready" && share && (
        <section className="space-y-2 rounded-xl border bg-card p-4">
          <h2 className="text-lg">{t("readyTitle")}</h2>
          <ReadyMessage
            shopLocale={owner.shopLocale}
            shopName={m.boutique.name}
            garment={order.garment}
            orderNumber={order.number}
            balancePaise={balanceDue}
            upiId={owner.upiId}
            linkUrl={share.linkUrl}
            phone={owner.phone}
          />
        </section>
      )}

      <section className="space-y-2 rounded-xl border bg-card p-4">
        <h2 className="text-lg">{t("designVersion", { version: order.designVersion })}</h2>
        {order.confirmation?.response === "confirmed" ? (
          <p className="text-sm">{t("confirmedAt", { version: order.designVersion, date: when(order.confirmation.at) })}</p>
        ) : order.confirmation?.response === "change_requested" ? (
          <div className="rounded-lg bg-accent p-3 text-sm">
            <p>{t("changeRequestedAt", { date: when(order.confirmation.at) })}</p>
            <p className="mt-1 whitespace-pre-wrap font-medium">{order.confirmation.note}</p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("waiting", { version: order.designVersion })}</p>
        )}
        {!order.confirmation && order.lastChangeRequest && (
          <p className="text-sm text-muted-foreground">
            {t("previousChange", { version: order.lastChangeRequest.version })} {order.lastChangeRequest.note}
          </p>
        )}
        {unconfirmedWork && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t("workStartedWarning", { version: order.designVersion })}</p>}
      </section>

      {share && owner && (
        <section className="space-y-2 rounded-xl border bg-card p-4">
          <h2 className="text-lg">{t("customerLink")}</h2>
          <ShareLink linkUrl={share.linkUrl} waHref={share.waHref} shopLocale={owner.shopLocale} hasPhone={!!owner.phone} />
        </section>
      )}

      {owner && (
        <section className="space-y-3 rounded-xl border bg-card p-4">
          <h2 className="text-lg">{p("title")}</h2>
          <Payments orderId={order.id} status={order.status} owner={owner} />
        </section>
      )}

      {owner && (
        <section className="space-y-3 rounded-xl border bg-card p-4">
          <h2 className="text-lg">{u("title")}</h2>
          <UpiBox upiId={owner.upiId} shopName={m.boutique.name} slug={m.boutique.slug} balancePaise={balanceDue} orderNumber={order.number} />
        </section>
      )}

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2 className="text-lg">{t("photos")}</h2>
        {order.photos.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noPhotos")}</p>
        ) : (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {order.photos.map((ph, i) => (
              <li key={ph.id} className="overflow-hidden rounded-lg border bg-muted">
                {ph.url ? (
                  <a href={ph.url} target="_blank" rel="noopener noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element -- signed URL; next/image would cache private photos */}
                    <img src={ph.url} alt={t("photoAltTyped", { type: t(ph.type), n: i + 1 })} className="aspect-square w-full object-cover" loading="lazy" />
                  </a>
                ) : (
                  <div className="aspect-square w-full" />
                )}
                <p className="px-2 py-1 text-xs text-muted-foreground">{t(ph.type)}</p>
              </li>
            ))}
          </ul>
        )}
        {order.voice && (
          <div>
            <h3 className="mb-1 text-sm font-medium">{t("voiceNote")}</h3>
            {order.voice.url ? <audio controls preload="none" src={order.voice.url} className="h-11 w-full max-w-md">{t("audioUnsupported")}</audio> : null}
          </div>
        )}
        <div>
          <h3 className="text-sm font-medium text-muted-foreground">{t("designNotes")}</h3>
          <p className="whitespace-pre-wrap">{order.notes ?? <span className="text-muted-foreground">{t("noNotes")}</span>}</p>
        </div>
      </section>

      <section className="space-y-2 rounded-xl border bg-card p-4">
        <h2 className="text-lg">{t("measurement")}</h2>
        {order.measurement ? (
          <>
            <p className="text-sm text-muted-foreground">{when(order.measurement.createdAt)}</p>
            <Values garment={order.measurement.garment} m={order.measurement} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t("noMeasurementLinked")}</p>
        )}
      </section>
    </div>
  );
}
