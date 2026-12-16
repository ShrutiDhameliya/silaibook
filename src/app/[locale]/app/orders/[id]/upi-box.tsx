import QRCode from "qrcode";
import { getLocale, getTranslations } from "next-intl/server";
import { CopyButton } from "@/components/copy-button";
import { linkButtonClass } from "@/components/form-styles";
import { Link } from "@/i18n/navigation";
import { formatPaise } from "@/lib/money";
import { upiLink } from "@/lib/upi";
import { cn } from "@/lib/utils";

// Owner only. UPI deep link, QR code (SVG rendered on the server, no client
// JS) and the UPI ID as text with a copy button: some UPI apps refuse a
// prefilled amount for personal UPI IDs, and then the customer pays by ID.
export async function UpiBox(props: { upiId: string | null; shopName: string; slug: string; balancePaise: number; orderNumber: number }) {
  const t = await getTranslations("Upi");
  const locale = await getLocale();
  const amount = formatPaise(props.balancePaise, locale);

  if (!props.upiId) {
    return (
      <div className="space-y-2">
        <p className="text-sm">{t("noUpi")}</p>
        <Link href="/app/settings" className={cn(linkButtonClass, "border bg-background hover:bg-muted")}>{t("openSettings")}</Link>
      </div>
    );
  }
  if (props.balancePaise <= 0) return <p className="text-sm text-muted-foreground">{t("nothingDue")}</p>;

  const link = upiLink({ upiId: props.upiId, shopName: props.shopName, slug: props.slug, amountPaise: props.balancePaise, orderNumber: props.orderNumber });
  if (!link) return <p className="text-sm text-muted-foreground">{t("nothingDue")}</p>;
  const svg = await QRCode.toString(link, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#24181D", light: "#FFFFFF" } });

  return (
    <div className="space-y-3">
      <p className="text-lg font-medium tabular-nums">{t("amount", { amount })}</p>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <figure className="w-48 shrink-0 rounded-lg border bg-white p-2">
          {/* QR code SVG generated on the server from our own link (paths only). */}
          <div role="img" aria-label={t("qrAlt", { amount })} className="[&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
          <figcaption className="pt-1 text-center text-xs text-muted-foreground">{t("scan")}</figcaption>
        </figure>
        <div className="min-w-0 space-y-3">
          <a href={link} className={cn(linkButtonClass, "bg-primary text-primary-foreground hover:bg-primary/80")}>{t("open")}</a>
          <div>
            <p className="text-sm text-muted-foreground">{t("upiId")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="break-all font-medium" dir="ltr">{props.upiId}</span>
              <CopyButton text={props.upiId} label={t("copy")} copiedLabel={t("copied")} />
            </div>
          </div>
          <p className="text-sm text-muted-foreground">{t("personalIdNote", { amount })}</p>
        </div>
      </div>
      <p className="rounded-lg bg-accent p-3 text-sm">{t("cannotSee")}</p>
    </div>
  );
}
