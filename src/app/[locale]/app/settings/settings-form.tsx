"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/form-styles";
import { LOCALE_LABELS, routing, type Locale } from "@/i18n/routing";
import { saveSettings, type SettingsState } from "@/lib/settings/actions";
import { cn } from "@/lib/utils";

// Owner only (the page checks can(role, "shop.editSettings")).
export function SettingsForm({ initial }: { initial: { upiId: string; dailyCapacity: number; locale: Locale } }) {
  const t = useTranslations("Settings");
  const c = useTranslations("Common");
  const v = useTranslations("Validation");
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveSettings, {});
  const fe = state.fieldErrors ?? {};

  return (
    <form action={action} className="space-y-4" noValidate>
      {state.ok && <p role="status" className="rounded-lg bg-accent p-3 text-sm">{t("saved")}</p>}
      {state.error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t(`errors.${state.error}`)}</p>}
      <div>
        <label htmlFor="upiId" className="text-sm font-medium">{t("upiId")}</label>
        <input
          id="upiId" name="upiId" autoComplete="off" autoCapitalize="none" spellCheck={false} lang="en" dir="ltr" maxLength={320}
          className={cn(inputClass, "mt-1")} defaultValue={initial.upiId} aria-invalid={!!fe.upiId} aria-describedby={fe.upiId ? "upi-err" : "upi-hint"}
        />
        {fe.upiId ? <p id="upi-err" className="mt-1 text-sm text-destructive">{v(fe.upiId)}</p> : <p id="upi-hint" className="mt-1 text-sm text-muted-foreground">{t("upiIdHint")}</p>}
      </div>
      <div>
        <label htmlFor="dailyCapacity" className="text-sm font-medium">{t("dailyCapacity")}</label>
        <input
          id="dailyCapacity" name="dailyCapacity" inputMode="numeric" lang="en" dir="ltr" maxLength={3}
          className={cn(inputClass, "mt-1 w-32")} defaultValue={String(initial.dailyCapacity)} aria-invalid={!!fe.dailyCapacity} aria-describedby="cap-hint"
        />
        {fe.dailyCapacity ? <p className="mt-1 text-sm text-destructive">{v(fe.dailyCapacity)}</p> : <p id="cap-hint" className="mt-1 text-sm text-muted-foreground">{t("dailyCapacityHint")}</p>}
      </div>
      <div>
        <label htmlFor="locale" className="text-sm font-medium">{t("locale")}</label>
        <select id="locale" name="locale" className={cn(inputClass, "mt-1 w-auto")} defaultValue={initial.locale}>
          {routing.locales.map((l) => <option key={l} value={l} lang={l}>{LOCALE_LABELS[l]}</option>)}
        </select>
      </div>
      <Button type="submit" size="lg" disabled={pending} aria-busy={pending}>{pending ? c("saving") : c("save")}</Button>
    </form>
  );
}
