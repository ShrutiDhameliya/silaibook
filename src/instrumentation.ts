// Runs once when a server instance starts (Next.js instrumentation).
// Production must not start without SITE_URL (decisions.md, Phase 3).
// The Node-only check lives in its own module so the Edge build never sees it.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./lib/startup-check");
  }
}
