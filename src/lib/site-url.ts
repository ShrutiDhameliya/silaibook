import "server-only";
import { normaliseSiteUrl } from "./site-url-check";

// Absolute origin for links we send out (customer link, WhatsApp).
// Development falls back to localhost. Production must set SITE_URL;
// src/instrumentation.ts refuses to start without it.
export function siteUrl(): string {
  const raw = process.env.SITE_URL?.trim();
  if (raw) return normaliseSiteUrl(raw);
  if (process.env.NODE_ENV !== "production") return "http://localhost:3000";
  throw new Error("SITE_URL is not set. Set it to the public origin, e.g. https://silaibook.in");
}
