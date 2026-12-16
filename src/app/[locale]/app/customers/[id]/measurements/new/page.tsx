import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { Link } from "@/i18n/navigation";
import { linkButtonClass } from "@/components/form-styles";
import { requireMembership } from "@/lib/auth";
import { getCustomer } from "@/lib/customers/data";
import { GARMENTS, isGarment } from "@/lib/measurements/garments";
import { latestMeasurement } from "@/lib/measurements/data";
import { toFormValues } from "@/lib/measurements/schema";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { MeasurementForm } from "../../../measurement-form";
import { OwnerOnly } from "../../../owner-only";
import { FormSkeleton } from "../../../skeletons";

type Props = PageProps<"/[locale]/app/customers/[id]/measurements/new">;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Measurements");
  return { title: t("add") };
}

export default function NewMeasurementPage({ params, searchParams }: Props) {
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Suspense fallback={<FormSkeleton />}>
        <Gate params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Gate({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  const { id } = await params;
  if (!can(m.role, "measurement.create")) return <OwnerOnly backHref={`/app/customers/${id}`} />;
  if (!z.uuid().safeParse(id).success) notFound();

  const db = await createClient();
  const customer = await getCustomer(db, m, id);
  if (!customer) notFound();

  const t = await getTranslations("Measurements");
  const g = await getTranslations("Garments");
  const ct = await getTranslations("Customers");
  const garment = (await searchParams).garment;
  const back = (
    <Link href={`/app/customers/${id}`} className={cn(linkButtonClass, "-ml-2 px-2 hover:bg-muted")}>← {customer.name}</Link>
  );

  if (!isGarment(garment)) {
    return (
      <>
        {back}
        <h1 className="text-2xl">{t("chooseGarment")}</h1>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {GARMENTS.map((x) => (
            <li key={x}>
              <Link
                href={{ pathname: `/app/customers/${id}/measurements/new`, query: { garment: x } }}
                className={cn(linkButtonClass, "w-full border bg-card hover:bg-muted")}
              >
                {g(x)}
              </Link>
            </li>
          ))}
        </ul>
      </>
    );
  }

  const latest = await latestMeasurement(db, m, id, garment);
  const format = await getFormatter();
  const previous = latest
    ? {
        values: toFormValues(garment, latest.values),
        dateLabel: format.dateTime(new Date(latest.createdAt), { dateStyle: "medium", timeStyle: "short" }),
      }
    : null;

  return (
    <>
      {back}
      <h1 className="text-2xl">{t("newTitle", { garment: g(garment) })}</h1>
      <p className="sr-only">{ct("name")}: {customer.name}</p>
      <div className="rounded-xl border bg-card p-4 sm:p-5">
        <MeasurementForm key={garment} customerId={id} garment={garment} previous={previous} />
      </div>
    </>
  );
}
