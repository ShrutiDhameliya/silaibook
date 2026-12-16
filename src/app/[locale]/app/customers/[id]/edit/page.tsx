import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { requireMembership } from "@/lib/auth";
import { getCustomer } from "@/lib/customers/data";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { CustomerForm } from "../../customer-form";
import { OwnerOnly } from "../../owner-only";
import { FormSkeleton } from "../../skeletons";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Customers");
  return { title: t("editTitle") };
}

export default async function EditCustomerPage({ params }: PageProps<"/[locale]/app/customers/[id]/edit">) {
  const t = await getTranslations("Customers");
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <h1 className="text-2xl">{t("editTitle")}</h1>
      <Suspense fallback={<FormSkeleton />}>
        <Gate params={params} />
      </Suspense>
    </div>
  );
}

async function Gate({ params }: { params: PageProps<"/[locale]/app/customers/[id]/edit">["params"] }) {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  const { id } = await params;
  if (!can(m.role, "customer.edit")) return <OwnerOnly backHref={`/app/customers/${id}`} />;
  if (!z.uuid().safeParse(id).success) notFound();
  const customer = await getCustomer(await createClient(), m, id);
  if (!customer) notFound();
  return (
    <div className="rounded-xl border bg-card p-4 sm:p-5">
      <CustomerForm
        mode="edit"
        id={customer.id}
        defaults={{ name: customer.name, notes: customer.notes ?? "", phone: customer.phone ?? "" }}
      />
    </div>
  );
}
