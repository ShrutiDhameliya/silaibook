import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { linkButtonClass } from "@/components/form-styles";
import { cn } from "@/lib/utils";

export default async function CustomerNotFound() {
  const t = await getTranslations("Customers");
  return (
    <div className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
      <h1 className="text-xl text-wine">{t("notFoundTitle")}</h1>
      <p className="mt-2 text-muted-foreground">{t("notFoundBody")}</p>
      <Link href="/app/customers" className={cn(linkButtonClass, "mt-4 bg-primary text-primary-foreground hover:bg-primary/80")}>
        {t("backToList")}
      </Link>
    </div>
  );
}
