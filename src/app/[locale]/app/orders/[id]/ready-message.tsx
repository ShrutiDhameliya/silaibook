import { getTranslations } from "next-intl/server";
import { linkButtonClass } from "@/components/form-styles";
import { isGarment } from "@/lib/measurements/garments";
import { formatPaise } from "@/lib/money";
import { cn } from "@/lib/utils";
import { waLink } from "@/lib/whatsapp";

// Owner only (the page renders it only when order.owner exists). Built on the
// server in the shop's language. WhatsApp does not make upi:// links tappable,
// so the message gives the balance, the UPI ID as text, and the order link,
// whose Pay button opens the UPI app.
export async function ReadyMessage(props: {
  shopLocale: "en" | "hi" | "gu";
  shopName: string;
  garment: string;
  orderNumber: number;
  balancePaise: number;
  upiId: string | null;
  linkUrl: string;
  phone: string | null;
}) {
  const t = await getTranslations("Orders");
  const wt = await getTranslations({ locale: props.shopLocale, namespace: "WhatsApp" });
  const wg = await getTranslations({ locale: props.shopLocale, namespace: "Garments" });
  const values = {
    shop: props.shopName,
    garment: isGarment(props.garment) ? wg(props.garment) : props.garment,
    number: props.orderNumber,
    balance: formatPaise(props.balancePaise, props.shopLocale),
    upiId: props.upiId ?? "",
    link: props.linkUrl,
  };
  const text = props.balancePaise <= 0 ? wt("readyPaid", values) : props.upiId ? wt("readyWithUpi", values) : wt("readyPayAtShop", values);

  return (
    <div className="space-y-2">
      <p className="whitespace-pre-wrap rounded-lg bg-muted p-3 text-sm" lang={props.shopLocale}>{text}</p>
      <a href={waLink(props.phone, text)} target="_blank" rel="noopener noreferrer" className={cn(linkButtonClass, "bg-[#1f7a4d] text-white hover:bg-[#1f7a4d]/90")}>
        {t("sendReady")}
      </a>
      {!props.phone && <p className="text-sm text-muted-foreground">{t("noPhoneHint")}</p>}
    </div>
  );
}
