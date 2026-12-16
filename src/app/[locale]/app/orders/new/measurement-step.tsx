"use client";

import { useTranslations } from "next-intl";
import { inputClass } from "@/components/form-styles";
import { GARMENTS, MAX_CUSTOM_ITEMS, fieldsFor, type Garment, type StandardGarment } from "@/lib/measurements/garments";
import type { LatestMeasurement } from "@/lib/orders/actions";
import type { ValidationKey } from "@/lib/validation/boutique";
import { cn } from "@/lib/utils";

export type MeasurementChoice = "latest" | "new" | "none";
export type NewValues = { [field: string]: unknown; custom?: { label: string; value: string }[] };

export const emptyNewValues = (g: Garment): NewValues =>
  g === "other"
    ? ({ custom: Array.from({ length: 4 }, () => ({ label: "", value: "" })) } as NewValues)
    : (Object.fromEntries(fieldsFor(g as StandardGarment).map((f) => [f, ""])) as NewValues);

export function MeasurementStep(props: {
  garment: Garment | null;
  onGarment: (g: Garment) => void;
  latest: LatestMeasurement[] | null;
  choice: MeasurementChoice;
  onChoice: (c: MeasurementChoice) => void;
  values: NewValues;
  onValues: (v: NewValues) => void;
  errors: Record<string, ValidationKey>;
  dateLabel: (iso: string) => string;
}) {
  const t = useTranslations("Orders");
  const g = useTranslations("Garments");
  const f = useTranslations("Fields");
  const mt = useTranslations("Measurements");
  const v = useTranslations("Validation");
  const latest = props.garment ? props.latest?.find((m) => m.garment === props.garment) : undefined;

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">{mt("chooseGarment")}</legend>
        <div className="flex flex-wrap gap-2">
          {GARMENTS.map((x) => (
            <button
              key={x}
              type="button"
              aria-pressed={props.garment === x}
              onClick={() => props.onGarment(x)}
              className={cn(
                "min-h-11 rounded-lg border px-4 text-sm font-medium transition-colors duration-150",
                props.garment === x ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
              )}
            >
              {g(x)}
            </button>
          ))}
        </div>
        {props.errors.garment && <p className="mt-1 text-sm text-destructive">{v(props.errors.garment)}</p>}
      </fieldset>

      {props.garment && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">{mt("title")}</legend>
          {props.latest === null ? (
            <div className="h-11 animate-pulse rounded-lg bg-muted" aria-busy="true" />
          ) : (
            <>
              {latest ? (
                <Radio checked={props.choice === "latest"} onChange={() => props.onChoice("latest")} label={t("useLatest", { date: props.dateLabel(latest.createdAt) })} />
              ) : (
                <p className="text-sm text-muted-foreground">{t("noLatest", { garment: g(props.garment) })}</p>
              )}
              <Radio checked={props.choice === "new"} onChange={() => props.onChoice("new")} label={t("takeNew")} />
              <Radio checked={props.choice === "none"} onChange={() => props.onChoice("none")} label={t("noMeasurement")} />
            </>
          )}
        </fieldset>
      )}

      {props.garment && props.choice === "new" && (
        <div className="rounded-xl border bg-card p-3">
          {props.errors._form && <p role="alert" className="mb-2 text-sm text-destructive">{v(props.errors._form)}</p>}
          {props.garment === "other" ? (
            <div className="space-y-2">
              {(props.values.custom ?? []).slice(0, MAX_CUSTOM_ITEMS).map((row, i) => (
                <div key={i} className="grid grid-cols-[1fr_6rem] gap-2">
                  <input
                    aria-label={`${mt("customLabel")} ${i + 1}`}
                    placeholder={mt("customLabel")}
                    className={inputClass}
                    value={row.label}
                    onChange={(e) => {
                      const custom = [...(props.values.custom ?? [])];
                      custom[i] = { ...custom[i], label: e.target.value };
                      props.onValues({ ...props.values, custom });
                    }}
                  />
                  <input
                    aria-label={`${mt("customValue")} ${i + 1}`}
                    placeholder={mt("customValue")}
                    inputMode="decimal"
                    lang="en"
                    dir="ltr"
                    className={inputClass}
                    value={row.value}
                    onChange={(e) => {
                      const custom = [...(props.values.custom ?? [])];
                      custom[i] = { ...custom[i], value: e.target.value };
                      props.onValues({ ...props.values, custom });
                    }}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {fieldsFor(props.garment as StandardGarment).map((field) => (
                <div key={field}>
                  <label htmlFor={`nm-${field}`} className="text-sm font-medium">{f(field)}</label>
                  <input
                    id={`nm-${field}`}
                    inputMode="decimal"
                    lang="en"
                    dir="ltr"
                    maxLength={5}
                    className={cn(inputClass, "mt-1")}
                    value={String(props.values[field] ?? "")}
                    aria-invalid={!!props.errors[field]}
                    onChange={(e) => props.onValues({ ...props.values, [field]: e.target.value })}
                  />
                  {props.errors[field] && <p className="mt-1 text-sm text-destructive">{v(props.errors[field])}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Radio({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border bg-card px-3">
      <input type="radio" className="size-5 accent-wine" checked={checked} onChange={onChange} />
      <span>{label}</span>
    </label>
  );
}
