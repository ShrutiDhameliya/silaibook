"use client";

import { useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/form-styles";
import { quickCreateCustomer, searchCustomersForOrder, type CustomerOption } from "@/lib/orders/actions";
import type { ValidationKey } from "@/lib/validation/boutique";
import { cn } from "@/lib/utils";

export function CustomerStep({ value, onChange }: { value: CustomerOption | null; onChange: (c: CustomerOption | null) => void }) {
  const t = useTranslations("Orders");
  const ct = useTranslations("Customers");
  const v = useTranslations("Validation");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<CustomerOption[]>([]);
  const [searching, startSearch] = useTransition();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [errors, setErrors] = useState<Record<string, ValidationKey>>({});
  const [saving, startSave] = useTransition();

  useEffect(() => {
    if (value || adding) return;
    const id = setTimeout(() => {
      startSearch(async () => setResults(await searchCustomersForOrder(q)));
    }, 250);
    return () => clearTimeout(id);
  }, [q, value, adding]);

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border bg-card p-4">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{t("selectedCustomer")}</p>
          <p className="truncate text-lg font-medium">{value.name}</p>
          {value.phone && <p className="text-sm text-muted-foreground" dir="ltr">{value.phone}</p>}
        </div>
        <Button type="button" variant="outline" size="lg" onClick={() => onChange(null)}>{t("change")}</Button>
      </div>
    );
  }

  if (adding) {
    const save = () =>
      startSave(async () => {
        const r = await quickCreateCustomer(name, phone);
        if (r.ok) {
          onChange({ id: r.id, name: r.name ?? name, phone: phone.trim() ? phone.trim() : null });
          setAdding(false);
        } else setErrors(r.fieldErrors ?? { _form: "invalidReference" });
      });
    return (
      <div className="space-y-3 rounded-xl border bg-card p-4">
        <h3 className="text-base font-semibold">{t("newCustomer")}</h3>
        <div>
          <label htmlFor="nc-name" className="text-sm font-medium">{ct("name")}</label>
          <input id="nc-name" className={cn(inputClass, "mt-1")} value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} />
          {errors.name && <p className="mt-1 text-sm text-destructive">{v(errors.name)}</p>}
        </div>
        <div>
          <label htmlFor="nc-phone" className="text-sm font-medium">{ct("phone")}</label>
          <input id="nc-phone" type="tel" inputMode="tel" lang="en" dir="ltr" className={cn(inputClass, "mt-1")} value={phone} maxLength={20} onChange={(e) => setPhone(e.target.value)} aria-invalid={!!errors.phone} />
          {errors.phone ? <p className="mt-1 text-sm text-destructive">{v(errors.phone)}</p> : <p className="mt-1 text-sm text-muted-foreground">{ct("phoneHint")}</p>}
        </div>
        {errors._form && <p role="alert" className="text-sm text-destructive">{v(errors._form)}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="lg" onClick={save} disabled={saving} aria-busy={saving}>{t("addCustomer")}</Button>
          <Button type="button" variant="outline" size="lg" onClick={() => setAdding(false)}>{t("back")}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <label htmlFor="cust-search" className="text-sm font-medium">{t("searchCustomer")}</label>
      <input
        id="cust-search"
        type="search"
        autoComplete="off"
        className={inputClass}
        placeholder={t("searchCustomerHint")}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-busy={searching}
      />
      <ul className="divide-y rounded-xl border bg-card" aria-live="polite">
        {results.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onChange(c)} className="flex min-h-14 w-full flex-col items-start justify-center px-4 py-2 text-left hover:bg-muted">
              <span className="font-medium">{c.name}</span>
              {c.phone && <span className="text-sm text-muted-foreground" dir="ltr">{c.phone}</span>}
            </button>
          </li>
        ))}
        {results.length === 0 && !searching && <li className="px-4 py-3 text-sm text-muted-foreground">{t("noCustomerMatches")}</li>}
      </ul>
      <Button
        type="button"
        variant="secondary"
        size="lg"
        className="w-full"
        onClick={() => {
          setName(/\d/.test(q) ? "" : q);
          setPhone(/\d/.test(q) ? q : "");
          setAdding(true);
        }}
      >
        + {t("newCustomer")}
      </Button>
    </div>
  );
}
