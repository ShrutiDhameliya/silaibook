"use client";

import { useTranslations } from "next-intl";
import { inputClass } from "@/components/form-styles";
import { PAYMENT_METHODS, addDays, type PaymentMethod } from "@/lib/orders/status";
import type { ValidationKey } from "@/lib/validation/boutique";
import { cn } from "@/lib/utils";

export function MoneyStep(props: {
  today: string;
  dueDate: string;
  onDueDate: (d: string) => void;
  total: string;
  onTotal: (v: string) => void;
  advance: string;
  onAdvance: (v: string) => void;
  method: PaymentMethod | null;
  onMethod: (m: PaymentMethod) => void;
  errors: Record<string, ValidationKey>;
}) {
  const t = useTranslations("Orders");
  const v = useTranslations("Validation");
  const showMethod = props.advance.replace(/[₹,\s]/g, "") !== "" && Number(props.advance.replace(/[₹,\s]/g, "")) > 0;

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="due" className="text-sm font-medium">{t("dueDate")}</label>
        <input id="due" type="date" min={props.today} className={cn(inputClass, "mt-1")} value={props.dueDate} onChange={(e) => props.onDueDate(e.target.value)} aria-invalid={!!props.errors.dueDate} />
        <div className="mt-2 flex flex-wrap gap-2">
          {[3, 7, 14].map((d) => {
            const date = addDays(props.today, d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={props.dueDate === date}
                onClick={() => props.onDueDate(date)}
                className={cn("min-h-11 rounded-lg border px-4 text-sm", props.dueDate === date ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}
              >
                {t("inDays", { days: d })}
              </button>
            );
          })}
        </div>
        {props.errors.dueDate && <p className="mt-1 text-sm text-destructive">{v(props.errors.dueDate)}</p>}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="total" className="text-sm font-medium">{t("total")}</label>
          <input id="total" inputMode="decimal" lang="en" dir="ltr" maxLength={12} className={cn(inputClass, "mt-1")} value={props.total} onChange={(e) => props.onTotal(e.target.value)} aria-invalid={!!props.errors.total} />
          {props.errors.total && <p className="mt-1 text-sm text-destructive">{v(props.errors.total)}</p>}
        </div>
        <div>
          <label htmlFor="advance" className="text-sm font-medium">{t("advance")}</label>
          <input id="advance" inputMode="decimal" lang="en" dir="ltr" maxLength={12} className={cn(inputClass, "mt-1")} value={props.advance} onChange={(e) => props.onAdvance(e.target.value)} aria-invalid={!!props.errors.advance} />
          {props.errors.advance && <p className="mt-1 text-sm text-destructive">{v(props.errors.advance)}</p>}
        </div>
      </div>

      {showMethod && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t("method")}</legend>
          <div className="flex flex-wrap gap-2">
            {PAYMENT_METHODS.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={props.method === m}
                onClick={() => props.onMethod(m)}
                className={cn("min-h-11 rounded-lg border px-4 text-sm", props.method === m ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}
              >
                {t(`methods.${m}`)}
              </button>
            ))}
          </div>
          {props.errors.method && <p className="mt-1 text-sm text-destructive">{v(props.errors.method)}</p>}
        </fieldset>
      )}
    </div>
  );
}
