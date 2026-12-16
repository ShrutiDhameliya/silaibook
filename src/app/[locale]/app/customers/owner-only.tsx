import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { linkButtonClass } from "@/components/form-styles";
import { cn } from "@/lib/utils";

// Shown to staff who open an owner-only page directly (e.g. /app/customers/new).
export async function OwnerOnly({ backHref = "/app/customers" }: { backHref?: string }) {
  const c = await getTranslations("Common");
  return (
    <div role="alert" className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
      <p>{c("ownerOnly")}</p>
      <Link href={backHref} className={cn(linkButtonClass, "mt-4 border bg-background hover:bg-muted")}>
        {c("back")}
      </Link>
    </div>
  );
}
