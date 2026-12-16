"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { inputClass, linkButtonClass } from "@/components/form-styles";
import { LOCALE_LABELS, routing, type Locale } from "@/i18n/routing";
import { setShopLocale } from "@/lib/orders/actions";
import { cn } from "@/lib/utils";

// Owner only. The page renders this only when can(role, "order.share"),
// so staff never receive the link, the phone or the WhatsApp message.
export function ShareLink({ linkUrl, waHref, shopLocale, hasPhone }: { linkUrl: string; waHref: string; shopLocale: Locale; hasPhone: boolean }) {
  const t = useTranslations("Orders");
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(linkUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <label htmlFor="cust-link" className="sr-only">{t("customerLink")}</label>
        <input id="cust-link" readOnly value={linkUrl} className={cn(inputClass, "text-sm")} dir="ltr" onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" variant="outline" size="lg" onClick={copy} aria-live="polite">{copied ? t("copied") : t("copy")}</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <a href={waHref} target="_blank" rel="noopener noreferrer" className={cn(linkButtonClass, "bg-[#1f7a4d] text-white hover:bg-[#1f7a4d]/90")}>
          {t("whatsapp")}
        </a>
        <a href={linkUrl} target="_blank" rel="noopener noreferrer" className={cn(linkButtonClass, "border bg-background hover:bg-muted")}>
          {t("openLink")}
        </a>
        <label htmlFor="msg-locale" className="text-sm text-muted-foreground">{t("messageLanguage")}</label>
        <select
          id="msg-locale"
          className={cn(inputClass, "w-auto")}
          value={shopLocale}
          disabled={pending}
          onChange={(e) => startTransition(async () => {
            await setShopLocale(e.target.value);
            router.refresh();
          })}
        >
          {routing.locales.map((l) => <option key={l} value={l} lang={l}>{LOCALE_LABELS[l]}</option>)}
        </select>
      </div>
      {!hasPhone && <p className="text-sm text-muted-foreground">{t("noPhoneHint")}</p>}
    </div>
  );
}
