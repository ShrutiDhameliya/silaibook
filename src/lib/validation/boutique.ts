import { z } from "zod";
import type messages from "../../../messages/en.json";

// Error messages are keys into the "Validation" namespace of messages/*.json.
// Server Actions cannot translate (next/root-params is not available there),
// so they return keys and the form translates them.
export type ValidationKey = keyof (typeof messages)["Validation"];
const key = <K extends ValidationKey>(k: K) => k;

// Mirrors the checks on public.boutiques (0002_core_tables.sql).
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

// Shown when the link is empty, for example when the shop name is in
// Gujarati or Hindi and slugify() finds no a-z or 0-9 to use.
export const SLUG_ENGLISH_HINT = key("slugEnglish");

export const createBoutiqueSchema = z.object({
  name: z.string().trim().min(1, key("nameRequired")).max(120, key("nameTooLong")),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, { error: SLUG_ENGLISH_HINT, abort: true })
    .regex(SLUG_PATTERN, key("slugFormat")),
});

export type CreateBoutiqueInput = z.infer<typeof createBoutiqueSchema>;

// Onboarding hint rule (Phase 2 plan): show "Type your link in English letters"
// when the shop name has text but no a-z letters (e.g. Gujarati, Hindi or only
// digits), and the link is not valid yet. NFKD so "Café" counts as having letters.
export function needsEnglishSlugHint(name: string, slug: string): boolean {
  const n = name.trim();
  if (n === "") return false;
  if (/[a-z]/i.test(n.normalize("NFKD"))) return false;
  return !SLUG_PATTERN.test(slug.trim().toLowerCase());
}

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}
