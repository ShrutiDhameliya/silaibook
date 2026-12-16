import { z } from "zod";
import type { ValidationKey } from "@/lib/validation/boutique";
import {
  GARMENTS,
  MAX_CUSTOM_ITEMS,
  MAX_INCHES,
  MIN_INCHES,
  STEP_INCHES,
  fieldsFor,
  type Field,
  type Garment,
  type StandardGarment,
} from "./garments";

const key = <K extends ValidationKey>(k: K) => k;

// Stored shape of measurements.values (jsonb):
//   standard garments: { "<field>": number, ... }
//   other:             { "custom": [{ "label": string, "value": number }, ...] }
export type StandardValues = Partial<Record<Field, number>>;
export type CustomItem = { label: string; value: number };
export type MeasurementValues = StandardValues | { custom: CustomItem[] };

// Form inputs are text. "" means not measured. Accepts "34.5" and "34,5".
// One transform (not z.union): a failed union reports a generic "Invalid input"
// instead of our message key.
const inches = z.string().transform((s, ctx): number | "" => {
  const t = s.trim().replace(",", ".");
  if (t === "") return "";
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) {
    ctx.addIssue({ code: "custom", message: key("measurementNumber") });
    return z.NEVER;
  }
  const n = Number(t);
  if (n < MIN_INCHES || n > MAX_INCHES) {
    ctx.addIssue({ code: "custom", message: key("measurementRange") });
    return z.NEVER;
  }
  if (!Number.isInteger(n / STEP_INCHES)) {
    ctx.addIssue({ code: "custom", message: key("measurementStep") });
    return z.NEVER;
  }
  return n;
});

export const garmentSchema = z.enum(GARMENTS, { error: key("garmentInvalid") });

function standardSchema(garment: StandardGarment) {
  const shape = Object.fromEntries(fieldsFor(garment).map((f) => [f, inches.optional().default("")]));
  return z
    .object(shape)
    .transform((v): StandardValues => {
      const out: StandardValues = {};
      for (const [k, n] of Object.entries(v)) if (typeof n === "number") out[k as Field] = n;
      return out;
    })
    .refine((v) => Object.keys(v).length > 0, { error: key("measurementRequired"), path: ["_form"] });
}

const customItem = z
  .object({
    label: z.string().transform((s) => s.normalize("NFC").trim()).pipe(z.string().max(40, key("customLabelTooLong"))),
    value: inches,
  })
  .superRefine((it, ctx) => {
    if (it.label === "" && it.value !== "") ctx.addIssue({ code: "custom", message: key("customLabelRequired"), path: ["label"] });
    if (it.label !== "" && it.value === "") ctx.addIssue({ code: "custom", message: key("customValueRequired"), path: ["value"] });
  });

const customSchema = z
  .object({ custom: z.array(customItem).max(MAX_CUSTOM_ITEMS, key("customTooMany")) })
  .transform((v) => ({
    custom: v.custom.filter((i): i is CustomItem => i.label !== "" && typeof i.value === "number"),
  }))
  .refine((v) => v.custom.length > 0, { error: key("measurementRequired"), path: ["_form"] });

// One schema per garment type, used by the form (client) and the action (server).
export function measurementSchema(garment: Garment) {
  return garment === "other" ? customSchema : standardSchema(garment);
}

// Reads a stored row's values tolerantly (unknown keys and bad numbers are dropped),
// for display and "copy previous".
export function readStoredValues(garment: Garment, raw: unknown): MeasurementValues {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (garment === "other") {
    const list: unknown[] = Array.isArray(obj.custom) ? obj.custom : [];
    return {
      custom: list
        .filter((i): i is CustomItem => {
          const it = i as Partial<CustomItem> | null;
          return !!it && typeof it.label === "string" && typeof it.value === "number";
        })
        .slice(0, MAX_CUSTOM_ITEMS),
    };
  }
  const out: StandardValues = {};
  for (const f of fieldsFor(garment)) {
    const n = obj[f];
    if (typeof n === "number" && Number.isFinite(n)) out[f] = n;
  }
  return out;
}

// Rebuilds the form object from FormData for one garment type (server action).
export function readMeasurementForm(garment: Garment, formData: FormData): Record<string, unknown> {
  if (garment === "other") {
    const custom = Array.from({ length: MAX_CUSTOM_ITEMS }, (_, i) => ({
      label: String(formData.get(`custom.${i}.label`) ?? ""),
      value: String(formData.get(`custom.${i}.value`) ?? ""),
    })).filter((it) => it.label !== "" || it.value !== "");
    return { custom };
  }
  return Object.fromEntries(fieldsFor(garment).map((f) => [f, String(formData.get(f) ?? "")]));
}

// Form text values from stored values ("copy previous").
export function toFormValues(garment: Garment, values: MeasurementValues): Record<string, unknown> {
  if (garment === "other") {
    const items = "custom" in values ? values.custom : [];
    return { custom: items.map((i) => ({ label: i.label, value: String(i.value) })) };
  }
  const v = values as StandardValues;
  return Object.fromEntries(fieldsFor(garment).map((f) => [f, v[f] === undefined ? "" : String(v[f])]));
}
