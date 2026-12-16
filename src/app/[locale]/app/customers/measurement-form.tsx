"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import { useFieldArray, useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/form-styles";
import { createMeasurement, type MeasurementFormState } from "@/lib/measurements/actions";
import { MAX_CUSTOM_ITEMS, fieldsFor, type Garment, type StandardGarment } from "@/lib/measurements/garments";
import { measurementSchema } from "@/lib/measurements/schema";
import type { ValidationKey } from "@/lib/validation/boutique";
import { cn } from "@/lib/utils";

type FormShape = Record<string, string> & { custom?: { label: string; value: string }[] };

type Props = {
  customerId: string;
  garment: Garment;
  // Form values of the latest measurement of this garment, for "Copy previous".
  previous: { values: Record<string, unknown>; dateLabel: string } | null;
};

function emptyValues(garment: Garment): FormShape {
  if (garment === "other") return { custom: [{ label: "", value: "" }] } as FormShape;
  return Object.fromEntries(fieldsFor(garment as StandardGarment).map((f) => [f, ""])) as FormShape;
}

function messageAt(errors: FieldErrors, path: string): string | undefined {
  let node: unknown = errors;
  for (const part of path.split(".")) node = (node as Record<string, unknown> | undefined)?.[part];
  return (node as { message?: string } | undefined)?.message;
}

// Owner only (the page checks can(role, "measurement.create")). Saving always
// adds a new row; old measurements are never changed.
export function MeasurementForm({ customerId, garment, previous }: Props) {
  const t = useTranslations("Measurements");
  const g = useTranslations("Garments");
  const f = useTranslations("Fields");
  const v = useTranslations("Validation");
  const [state, formAction] = useActionState<MeasurementFormState, FormData>(
    createMeasurement.bind(null, customerId, garment),
    {},
  );
  const [pending, startTransition] = useTransition();
  const form = useForm<FormShape>({
    // The schema output (numbers) differs from the text inputs; the action re-parses.
    resolver: zodResolver(measurementSchema(garment) as never) as never,
    defaultValues: emptyValues(garment),
    mode: "onTouched",
  });
  const rows = useFieldArray({ control: form.control, name: "custom" as never });

  const err = (path: string): ValidationKey | undefined =>
    (messageAt(form.formState.errors, path) as ValidationKey | undefined) ?? state.fieldErrors?.[path];

  // Validate with React Hook Form, then post the native form fields to the action.
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    const el = e.currentTarget;
    void form.handleSubmit(() => {
      startTransition(() => formAction(new FormData(el)));
    })(e);
  };

  const copyPrevious = () => {
    if (previous) form.reset({ ...emptyValues(garment), ...(previous.values as FormShape) });
  };

  const garmentName = g(garment);
  const formError = err("_form");

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="flex flex-wrap items-center gap-2">
        {previous ? (
          <>
            <Button type="button" variant="secondary" size="lg" onClick={copyPrevious}>{t("copyPrevious")}</Button>
            <p className="text-sm text-muted-foreground">{t("copyPreviousHint", { date: previous.dateLabel })}</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t("noPrevious", { garment: garmentName })}</p>
        )}
      </div>

      {state.error && (
        <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t(`errors.${state.error}`)}</p>
      )}
      {formError && (
        <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{v(formError)}</p>
      )}

      {garment === "other" ? (
        <div className="space-y-3">
          {rows.fields.map((row, i) => (
            <div key={row.id} className="grid grid-cols-[1fr_6.5rem_auto] items-start gap-2">
              <div>
                <label htmlFor={`custom.${i}.label`} className="sr-only">{t("customLabel")}</label>
                <input
                  id={`custom.${i}.label`} placeholder={t("customLabel")} maxLength={40} className={inputClass}
                  aria-invalid={!!err(`custom.${i}.label`)}
                  {...form.register(`custom.${i}.label` as const)}
                />
                {err(`custom.${i}.label`) && <p className="mt-1 text-sm text-destructive">{v(err(`custom.${i}.label`)!)}</p>}
              </div>
              <div>
                <label htmlFor={`custom.${i}.value`} className="sr-only">{t("customValue")}</label>
                <input
                  id={`custom.${i}.value`} placeholder={t("customValue")} inputMode="decimal" lang="en" dir="ltr" className={inputClass}
                  aria-invalid={!!err(`custom.${i}.value`)}
                  {...form.register(`custom.${i}.value` as const)}
                />
                {err(`custom.${i}.value`) && <p className="mt-1 text-sm text-destructive">{v(err(`custom.${i}.value`)!)}</p>}
              </div>
              <Button type="button" variant="ghost" size="icon" onClick={() => rows.remove(i)} aria-label={t("removeRow", { n: i + 1 })}>
                ×
              </Button>
            </div>
          ))}
          {rows.fields.length < MAX_CUSTOM_ITEMS && (
            <Button type="button" variant="outline" size="lg" onClick={() => rows.append({ label: "", value: "" } as never)}>
              {t("addRow")}
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {fieldsFor(garment as StandardGarment).map((field) => {
            const e = err(field);
            return (
              <div key={field}>
                <label htmlFor={field} className="text-sm font-medium">{f(field)}</label>
                <div className="relative mt-1">
                  <input
                    id={field} inputMode="decimal" autoComplete="off" lang="en" dir="ltr" maxLength={5}
                    className={cn(inputClass, "pr-9")}
                    aria-invalid={!!e} aria-describedby={e ? `${field}-error` : undefined}
                    {...form.register(field)}
                  />
                  <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground" aria-hidden>
                    {t("unit")}
                  </span>
                </div>
                {e && <p id={`${field}-error`} className="mt-1 text-sm text-destructive">{v(e)}</p>}
              </div>
            );
          })}
        </div>
      )}

      <p className="text-sm text-muted-foreground">{t("appendOnlyNote")}</p>
      <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={pending} aria-busy={pending}>
        {pending ? t("saving") : t("save")}
      </Button>
    </form>
  );
}
