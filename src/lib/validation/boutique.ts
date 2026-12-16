import { z } from "zod";

// Mirrors the checks on public.boutiques (0002_core_tables.sql).
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

// Shown when the link is empty, for example when the shop name is in
// Gujarati or Hindi and slugify() finds no a-z or 0-9 to use.
export const SLUG_ENGLISH_HINT = "Type your link in English letters, for example rani-boutique.";

export const createBoutiqueSchema = z.object({
  name: z.string().trim().min(1, "Enter your shop name.").max(120, "Use 120 characters or fewer."),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, { error: SLUG_ENGLISH_HINT, abort: true })
    .regex(SLUG_PATTERN, "Use 3 to 40 lowercase letters, numbers or hyphens. Start and end with a letter or number."),
});

export type CreateBoutiqueInput = z.infer<typeof createBoutiqueSchema>;

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}