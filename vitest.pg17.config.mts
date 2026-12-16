import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
// Tests that run on real Postgres 17 (embedded-postgres, about 100 MB download
// on first install). Not part of `npm test`.
//   npm run test:pg17  -> the appointments SQL tests on Postgres 17, then the race test
//   npm run test:race  -> only the race test
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./src/test/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["supabase/tests/appointments.test.ts", "supabase/race/**/*.race.ts"],
    env: { SILAIBOOK_BACKEND: "pg17" },
    // Starting Postgres (initdb) and applying the migrations takes a while.
    hookTimeout: 180_000,
    testTimeout: 120_000,
    // One embedded server at a time.
    fileParallelism: false,
  },
});
