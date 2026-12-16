// Startup check used by src/instrumentation.ts. Kept free of "server-only" so
// instrumentation can import it; it only reads environment variables.
export function normaliseSiteUrl(raw: string): string {
  const u = new URL(raw);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("SITE_URL must be an http(s) URL");
  return u.origin;
}

export function assertSiteUrlForProduction(env: Record<string, string | undefined> = process.env) {
  if (env.NODE_ENV !== "production" || env.NEXT_PHASE === "phase-production-build") return;
  const raw = env.SITE_URL?.trim();
  if (!raw) throw new Error("SITE_URL is not set. Set it to the public origin, e.g. https://silaibook.in");
  normaliseSiteUrl(raw);
}
