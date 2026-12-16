import { z } from "zod";
import type { ValidationKey } from "@/lib/validation/boutique";

const key = <K extends ValidationKey>(k: K) => k;

// Same rule as the check on public.customer_contacts (0002).
export const PHONE_PATTERN = /^\+?[0-9]{8,15}$/;

// Normalises what people type into the stored form.
// 98765 43210, 098765-43210, +91 98765 43210, 0091... -> +919876543210.
// Anything else keeps its digits (and a leading +) and is then validated.
export function normalizePhone(input: string): string {
  const raw = input.trim();
  if (raw === "") return "";
  const plus = raw.startsWith("+");
  let d = raw.replace(/\D/g, "");
  if (!plus && d.startsWith("00")) return "+" + d.slice(2);
  if (plus) return "+" + d;
  if (d.length === 11 && d.startsWith("0") && /^[6-9]/.test(d.slice(1))) d = d.slice(1);
  if (d.length === 10 && /^[6-9]/.test(d)) return "+91" + d;
  if (d.length === 12 && d.startsWith("91") && /^[6-9]/.test(d.slice(2))) return "+" + d;
  return d;
}

export const customerSchema = z.object({
  name: z
    .string()
    .transform((s) => s.normalize("NFC").trim())
    .pipe(z.string().min(1, key("customerNameRequired")).max(120, key("customerNameTooLong"))),
  notes: z
    .string()
    .transform((s) => s.normalize("NFC").trim())
    .pipe(z.string().max(2000, key("notesTooLong"))),
  phone: z
    .string()
    .transform(normalizePhone)
    .refine((p) => p === "" || PHONE_PATTERN.test(p), { error: key("phoneInvalid") }),
});

export type CustomerFormValues = z.input<typeof customerSchema>;
export type CustomerInput = z.output<typeof customerSchema>;

// Search text: NFC so Gujarati and Hindi names match how they were stored.
// LIKE wildcards are escaped; "*" is removed because PostgREST treats it as "%".
export function searchPattern(q: string): string | null {
  const t = q.normalize("NFC").trim().replace(/\*/g, "").slice(0, 100);
  if (t === "") return null;
  return `%${t.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
}

// Digits for a phone search (owner only), or null when too short to be useful.
export function phoneDigits(q: string): string | null {
  const d = q.replace(/\D/g, "");
  return d.length >= 3 ? d : null;
}
