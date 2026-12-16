"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { inputClass } from "@/components/form-styles";
import { GARMENTS } from "@/lib/measurements/garments";
import { ORDER_DUE_FILTERS } from "@/lib/orders/schema";
import { STATUSES } from "@/lib/orders/status";
import { cn } from "@/lib/utils";

type F = { q: string; status: string; due: string; garment: string };

// Filters live in the URL (?q, status, due, garment); the list renders on the server.
export function OrderFilters({ initial }: { initial: F }) {
  const t = useTranslations("Orders");
  const s = useTranslations("Status");
  const g = useTranslations("Garments");
  const router = useRouter();
  const [f, setF] = useState<F>(initial);
  const [pending, startTransition] = useTransition();
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = setTimeout(() => {
      const query = Object.fromEntries(Object.entries({ ...f, q: f.q.trim() }).filter(([, v]) => v !== ""));
      startTransition(() => router.replace({ pathname: "/app/orders", query }));
    }, 300);
    return () => clearTimeout(id);
  }, [f, router]);

  const select = cn(inputClass, "pr-8");
  const active = f.q || f.status || f.due || f.garment;
  return (
    <div className="space-y-2" aria-busy={pending}>
      <label htmlFor="order-search" className="sr-only">{t("searchLabel")}</label>
      <input id="order-search" type="search" className={inputClass} placeholder={t("searchPlaceholder")} maxLength={100} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="sr-only" htmlFor="f-status">{t("filterStatus")}</label>
        <select id="f-status" className={select} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
          <option value="">{t("allStatuses")}</option>
          {STATUSES.map((x) => <option key={x} value={x}>{s(x)}</option>)}
        </select>
        <label className="sr-only" htmlFor="f-due">{t("filterDue")}</label>
        <select id="f-due" className={select} value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })}>
          <option value="">{t("anyDue")}</option>
          {ORDER_DUE_FILTERS.map((x) => <option key={x} value={x}>{t(`dueFilter.${x}`)}</option>)}
        </select>
        <label className="sr-only" htmlFor="f-garment">{t("filterGarment")}</label>
        <select id="f-garment" className={select} value={f.garment} onChange={(e) => setF({ ...f, garment: e.target.value })}>
          <option value="">{t("allGarments")}</option>
          {GARMENTS.map((x) => <option key={x} value={x}>{g(x)}</option>)}
        </select>
      </div>
      {active && (
        <button type="button" className="min-h-11 text-sm underline underline-offset-4" onClick={() => setF({ q: "", status: "", due: "", garment: "" })}>
          {t("clearFilters")}
        </button>
      )}
    </div>
  );
}
