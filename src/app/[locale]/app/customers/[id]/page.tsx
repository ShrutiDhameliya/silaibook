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
import { GARMENTS } from "@/lib/measurements/garments";
import { listMeasurements } from "@/lib/measurements/data";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { DeleteCustomer } from "../delete-customer";
import { MeasurementHistory } from "../measurement-history";
import { DetailSkeleton } from "../skeletons";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Customers");
  return { title: t("title") };
}

export default async function CustomerPage({ params }: PageProps<"/[locale]/app/customers/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Detail params={params} />
    </Suspense>
  );
}

async function Detail({ params }: { params: PageProps<"/[locale]/app/customers/[id]">["params"] }) {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const db = await createClient();
  const customer = await getCustomer(db, m, id);
  if (!customer) notFound();
  const groups = await listMeasurements(db, m, id);

  const t = await getTranslations("Customers");
  const mt = await getTranslations("Measurements");
  const g = await getTranslations("Garments");
  const format = await getFormatter();
  const owner = can(m.role, "customer.edit");

  return (
    <div className="space-y-5">
      <Link href="/app/customers" className={cn(linkButtonClass, "-ml-2 px-2 hover:bg-muted")}>← {t("backToList")}</Link>

      <section className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
        <h1 className="text-2xl break-words">{customer.name}</h1>
        {"phone" in customer && (
          <p className="flex flex-wrap items-center gap-2">
            {customer.phone ? (
              <>
                <span dir="ltr">{customer.phone}</span>
                <a href={`tel:${customer.phone}`} className={cn(linkButtonClass, "border bg-background hover:bg-muted")}>{t("call")}</a>
              </>
            ) : (
              <span className="text-muted-foreground">{t("noPhone")}</span>
            )}
          </p>
        )}
        <div>
          <h2 className="text-sm font-medium text-muted-foreground">{t("notes")}</h2>
          <p className="whitespace-pre-wrap">{customer.notes ?? <span className="text-muted-foreground">{t("noNotes")}</span>}</p>
        </div>
        {owner && (
          <div className="flex flex-wrap gap-2 pt-1">
            <Link href={`/app/customers/${customer.id}/edit`} className={cn(linkButtonClass, "border bg-background hover:bg-muted")}>
              {t("editTitle")}
            </Link>
            {can(m.role, "customer.delete") && <DeleteCustomer id={customer.id} name={customer.name} />}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-xl">{mt("title")}</h2>
        {can(m.role, "measurement.create") && (
          <div>
            <p className="mb-2 text-sm text-muted-foreground">{mt("add")}</p>
            <ul className="flex flex-wrap gap-2">
              {GARMENTS.map((garment) => (
                <li key={garment}>
                  <Link
                    href={{ pathname: `/app/customers/${customer.id}/measurements/new`, query: { garment } }}
                    className={cn(linkButtonClass, "border bg-card hover:bg-muted")}
                  >
                    + {g(garment)}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        {groups.length === 0 ? (
          <div className="rounded-xl border border-dashed bg-card p-6 text-center">
            <p className="font-medium">{mt("empty")}</p>
            {can(m.role, "measurement.create") && <p className="mt-1 text-sm text-muted-foreground">{mt("emptyOwner")}</p>}
          </div>
        ) : (
          groups.map((group) => (
            <MeasurementHistory
              key={group.garment}
              group={group}
              dates={group.history.map((h) => format.dateTime(new Date(h.createdAt), { dateStyle: "medium", timeStyle: "short" }))}
            />
          ))
        )}
      </section>
    </div>
  );
}
