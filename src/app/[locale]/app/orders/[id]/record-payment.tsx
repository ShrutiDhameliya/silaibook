"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/form-styles";
import { parseRupees, paiseToDb } from "@/lib/money";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/orders/status";
import { recordPayment, type PaymentFormState } from "@/lib/payments/actions";
import { cn } from "@/lib/utils";

// Owner only. "Mark received": amount (default: the balance), method, time.
// More than the balance needs the tick box; the database checks the same.
export function RecordPayment({ orderId, balancePaise, balanceText }: { orderId: string; balancePaise: number; balanceText: string }) {
  const t = useTranslations("Payments");
  const o = useTranslations("Orders");
  const v = useTranslations("Validation");
  const router = useRouter();
  const [state, action, pending] = useActionState<PaymentFormState, FormData>(recordPayment.bind(null, orderId), {});
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(balancePaise > 0 ? paiseToDb(balancePaise).replace(/\.00$/, "") : "");
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok) router.refresh();
  }, [state, router]);

  const typed = parseRupees(amount);
  const over = typeof typed === "number" && !Number.isNaN(typed) && typed > balancePaise;
  const fe = state.fieldErrors ?? {};

  if (!open) {
    return (
      <div className="space-y-2">
        {state.ok && <p role="status" className="text-sm">{t("saved")}</p>}
        <Button type="button" size="lg" className="w-full sm:w-auto" onClick={() => setOpen(true)}>{t("record")}</Button>
      </div>
    );
  }

  return (
    <form ref={formRef} action={action} className="space-y-3 rounded-lg border bg-background p-3" noValidate>
      <h3 className="font-medium">{t("recordTitle")}</h3>
      {state.ok && <p role="status" className="rounded-lg bg-accent p-3 text-sm">{t("saved")}</p>}
      {state.error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t(`errors.${state.error}`, { balance: balanceText })}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="pay-amount" className="text-sm font-medium">{t("amount")}</label>
          <input id="pay-amount" name="amount" inputMode="decimal" lang="en" dir="ltr" maxLength={12} className={cn(inputClass, "mt-1")} value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!fe.amount} />
          {fe.amount && <p className="mt-1 text-sm text-destructive">{v(fe.amount)}</p>}
        </div>
        <div>
          <label htmlFor="pay-at" className="text-sm font-medium">{t("receivedAt")}</label>
          <input id="pay-at" name="receivedAt" type="datetime-local" className={cn(inputClass, "mt-1")} aria-describedby="pay-at-hint" aria-invalid={!!fe.receivedAt} />
          {fe.receivedAt ? <p className="mt-1 text-sm text-destructive">{v(fe.receivedAt)}</p> : <p id="pay-at-hint" className="mt-1 text-sm text-muted-foreground">{t("receivedAtHint")}</p>}
        </div>
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">{t("method")}</legend>
        <input type="hidden" name="method" value={method} />
        <div className="flex flex-wrap gap-2">
          {PAYMENT_METHODS.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={method === m}
              onClick={() => setMethod(m)}
              className={cn("min-h-11 rounded-lg border px-4 text-sm", method === m ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}
            >
              {o(`methods.${m}`)}
            </button>
          ))}
        </div>
      </fieldset>
      {(over || state.error === "needsOverpayConfirm") && (
        <div role="alert" className="space-y-2 rounded-lg bg-gold/15 p-3 text-sm">
          <p>{t("overpayWarning", { balance: balanceText })}</p>
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" name="allowOverpay" className="size-5 accent-wine" />
            <span>{t("overpayConfirm")}</span>
          </label>
        </div>
      )}
      <p className="text-sm text-muted-foreground">{t("cannotSee")}</p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row">
        <Button type="button" variant="outline" size="lg" onClick={() => setOpen(false)}>{t("cancel")}</Button>
        <Button type="submit" size="lg" disabled={pending} aria-busy={pending}>{pending ? t("saving") : t("save")}</Button>
      </div>
    </form>
  );
}
