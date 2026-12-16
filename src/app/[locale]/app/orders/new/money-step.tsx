"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { inputClass } from "@/components/form-styles";
import { parseRupees } from "@/lib/money";
import { deliveriesOnDay } from "@/lib/orders/actions";
import { PAYMENT_METHODS, addDays, type PaymentMethod } from "@/lib/orders/status";
import type { ValidationKey } from "@/lib/validation/boutique";
import { cn } from "@/lib/utils";

// Warns when the chosen day already has `capacity` deliveries or more. The
// owner may continue: it is a warning, not a block.
export function CapacityWarning({ date, excludeOrderId }: { date: string; excludeOrderId?: string }) {
  const t = useTranslations("Calendar");
  const [load, setLoad] = useState<{ date: string; count: number; capacity: number } | null>(null);
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    let alive = true;
    const id = setTimeout(async () => {
      const r = await deliveriesOnDay(date, excludeOrderId);
      if (alive && r) setLoad({ date, ...r });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [date, excludeOrderId]);
  if (!load || load.date !== date || load.count < load.capacity) return null;
  return (
    <p role="status" className="mt-2 rounded-lg bg-gold/15 p-3 text-sm">
      {t("overCapacityWarning", { count: load.count + 1, capacity: load.capacity })}
    </p>
  );
}

export function MoneyStep(props: {
  today: string;
  dueDate: string;
  onDueDate: (d: string) => void;
  trialDate: string;
  onTrialDate: (d: string) => void;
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
  const adv = parseRupees(props.advance);
  const showMethod = typeof adv === "number" && !Number.isNaN(adv) && adv > 0;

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
        <CapacityWarning date={props.dueDate} />
      </div>

      <div>
        <label htmlFor="trial" className="text-sm font-medium">{t("trialDate")}</label>
        <input
          id="trial" type="date" min={props.today} max={props.dueDate || undefined} className={cn(inputClass, "mt-1")}
          value={props.trialDate} onChange={(e) => props.onTrialDate(e.target.value)} aria-invalid={!!props.errors.trialDate} aria-describedby="trial-hint"
        />
        {props.errors.trialDate ? <p className="mt-1 text-sm text-destructive">{v(props.errors.trialDate)}</p> : <p id="trial-hint" className="mt-1 text-sm text-muted-foreground">{t("trialDateHint")}</p>}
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
