import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireMembership } from "@/lib/auth";
import { listMeasurements } from "@/lib/measurements/data";
import { paiseToDb } from "@/lib/money";
import { getOrder } from "@/lib/orders/data";
import { todayInIndia } from "@/lib/orders/status";
import { UUID_RE } from "@/lib/orders/upload-rules";
import { can } from "@/lib/permissions";
import { siteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";
import { OwnerOnly } from "../../../customers/owner-only";
import { FormSkeleton } from "../../../customers/skeletons";
import { EditOrderForm } from "./edit-order-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Orders");
  return { title: t("edit") };
}

type Props = PageProps<"/[locale]/app/orders/[id]/edit">;

export default async function EditOrderPage({ params }: Props) {
  const t = await getTranslations("Orders");
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl">{t("edit")}</h1>
      <Suspense fallback={<FormSkeleton />}>
        <Gate params={params} />
      </Suspense>
    </div>
  );
}

async function Gate({ params }: Pick<Props, "params">) {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  const { id } = await params;
  if (!can(m.role, "order.edit")) return <OwnerOnly backHref={`/app/orders/${id}`} />;
  if (!UUID_RE.test(id)) notFound();
  const db = await createClient();
  const order = await getOrder(db, m, id, { origin: siteUrl() });
  if (!order) notFound();
  // All measurements of this customer (append-only), newest first.
  const groups = await listMeasurements(db, m, order.customer.id);
  const measurements = groups.flatMap((gr) => gr.history.map((h) => ({ id: h.id, garment: h.garment, createdAt: h.createdAt })));

  return (
    <EditOrderForm
      orderId={order.id}
      boutiqueId={m.boutique.id}
      today={todayInIndia(new Date())}
      initial={{
        garment: order.garment,
        measurementId: order.measurement?.id ?? null,
        notes: order.notes ?? "",
        dueDate: order.dueDate,
        trialDate: order.trialDate,
        total: order.owner?.totalPaise == null ? "" : paiseToDb(order.owner.totalPaise),
      }}
      media={[
        ...order.photos.map((p) => ({ id: p.id, type: p.type, url: p.url })),
        ...(order.voice ? [{ id: order.voice.id, type: "voice" as const, url: order.voice.url }] : []),
      ]}
      measurements={measurements}
    />
  );
}
