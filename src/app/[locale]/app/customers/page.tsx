import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";
import { getFormatter, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { linkButtonClass } from "@/components/form-styles";
import { requireMembership } from "@/lib/auth";
import { LIST_LIMIT, listCustomers } from "@/lib/customers/data";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { ListSkeleton } from "./skeletons";
import { SearchBox } from "./search-box";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Customers");
  return { title: t("title") };
}

export default async function CustomersPage({ searchParams }: PageProps<"/[locale]/app/customers">) {
  const t = await getTranslations("Customers");
  return (
    <div className="space-y-4">
      <h1 className="text-2xl">{t("title")}</h1>
      <Suspense fallback={<ListSkeleton />}>
        <CustomerList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function CustomerList({ searchParams }: { searchParams: PageProps<"/[locale]/app/customers">["searchParams"] }) {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const customers = await listCustomers(await createClient(), m, q);
  const t = await getTranslations("Customers");
  const format = await getFormatter();
  const owner = can(m.role, "customer.create");

  return (
    <>
      <div className="flex gap-2">
        <SearchBox initial={q} phoneSearch={can(m.role, "customer.viewPhone")} />
        {owner && (
          <Link href="/app/customers/new" className={cn(linkButtonClass, "shrink-0 bg-primary text-primary-foreground hover:bg-primary/80")}>
            {t("new")}
          </Link>
        )}
      </div>

      {customers.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card p-6 text-center">
          {q ? (
            <p>{t("noResults", { q })}</p>
          ) : (
            <>
              <p className="font-medium">{t("empty")}</p>
              <p className="mt-1 text-sm text-muted-foreground">{owner ? t("emptyOwner") : t("emptyStaff")}</p>
            </>
          )}
        </div>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {customers.map((c) => (
            <li key={c.id}>
              <Link href={`/app/customers/${c.id}`} className="flex min-h-14 flex-col justify-center px-4 py-3 hover:bg-muted">
                <span className="font-medium">{c.name}</span>
                <span className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
                  {"phone" in c && c.phone ? <span dir="ltr">{c.phone}</span> : null}
                  {c.notes ? <span className="truncate">{c.notes}</span> : null}
                  <span>{t("updated", { date: format.dateTime(new Date(c.updatedAt), { dateStyle: "medium" }) })}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {customers.length >= LIST_LIMIT && <p className="text-sm text-muted-foreground">{t("limitNote", { count: LIST_LIMIT })}</p>}
    </>
  );
}
