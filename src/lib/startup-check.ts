// Node.js only (imported by src/instrumentation.ts when NEXT_RUNTIME is nodejs).
// Next.js keeps listening after a failing register() (every request then
// returns 500), so we log the reason and exit: the host sees a failed start.
import { assertSiteUrlForProduction } from "./site-url-check";

try {
  assertSiteUrlForProduction();
} catch (e) {
  console.error(`[startup] ${(e as Error).message}`);
  process.exit(1);
}
