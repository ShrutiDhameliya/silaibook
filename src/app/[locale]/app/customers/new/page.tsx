import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { requireMembership } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { CustomerForm } from "../customer-form";
import { OwnerOnly } from "../owner-only";
import { FormSkeleton } from "../skeletons";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Customers");
  return { title: t("createTitle") };
}

export default async function NewCustomerPage() {
  const t = await getTranslations("Customers");
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <h1 className="text-2xl">{t("createTitle")}</h1>
      <Suspense fallback={<FormSkeleton />}>
        <Gate />
      </Suspense>
    </div>
  );
}

async function Gate() {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  if (!can(m.role, "customer.create")) return <OwnerOnly />;
  return (
    <div className="rounded-xl border bg-card p-4 sm:p-5">
      <CustomerForm mode="create" />
    </div>
  );
}
