import { z } from "zod";
import { UPI_ID_RE } from "@/lib/upi";
import type { ValidationKey } from "@/lib/validation/boutique";

const key = <K extends ValidationKey>(k: K) => k;

// Temporary owner settings (Phase 4): UPI ID, daily capacity, message language.
export const settingsSchema = z.object({
  upiId: z
    .string()
    .transform((s) => s.trim().toLowerCase())
    .refine((s) => s === "" || UPI_ID_RE.test(s), { error: key("upiIdInvalid") })
    .transform((s) => (s === "" ? null : s)),
  dailyCapacity: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().regex(/^\d{1,3}$/, key("capacityInvalid")))
    .transform(Number)
    .pipe(z.number().int().min(1, key("capacityInvalid")).max(200, key("capacityInvalid"))),
  locale: z.enum(["en", "hi", "gu"]),
});
export type SettingsInput = z.output<typeof settingsSchema>;
