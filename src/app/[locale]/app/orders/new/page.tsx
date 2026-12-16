import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { requireMembership } from "@/lib/auth";
import { todayInIndia } from "@/lib/orders/status";
import { can } from "@/lib/permissions";
import { OwnerOnly } from "../../customers/owner-only";
import { FormSkeleton } from "../../customers/skeletons";
import { OrderWizard } from "./order-wizard";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Orders");
  return { title: t("new") };
}

export default async function NewOrderPage() {
  const t = await getTranslations("Orders");
  return (
    <div className="mx-auto max-w-2xl space-y-2">
      <h1 className="text-2xl">{t("new")}</h1>
      <Suspense fallback={<FormSkeleton />}>
        <Gate />
      </Suspense>
    </div>
  );
}

async function Gate() {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  if (!can(m.role, "order.create")) return <OwnerOnly backHref="/app/orders" />;
  // The owner's own boutique id is needed to build upload paths in the browser.
  return <OrderWizard boutiqueId={m.boutique.id} today={todayInIndia(new Date())} />;
}
