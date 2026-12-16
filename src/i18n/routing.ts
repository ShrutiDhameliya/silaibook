import { defineRouting } from "next-intl/routing";

// URLs never carry a locale (blueprint routes stay /app, /b/[slug], ...).
// The proxy rewrites /app to /<locale>/app internally.
// Locale order (decisions.md): saved NEXT_LOCALE cookie, then the browser's
// Accept-Language, then English.
export const routing = defineRouting({
  locales: ["en", "hi", "gu"],
  defaultLocale: "en",
  localePrefix: "never",
  localeDetection: true,
  localeCookie: { name: "NEXT_LOCALE", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 },
});

export type Locale = (typeof routing.locales)[number];

// Shown in their own script in every UI language.
export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  hi: "हिन्दी",
  gu: "ગુજરાતી",
};