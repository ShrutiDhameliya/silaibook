import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // "server-only" throws outside a React server build; tests import server modules directly.
      "server-only": fileURLToPath(new URL("./src/test/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    // The SQL suites boot PGlite and apply every migration in beforeAll; under a
    // busy CPU that can exceed the 10s default and skip the whole suite.
    hookTimeout: 60_000,
    server: {
      deps: {
        // next-intl's ESM imports "next/server" without an extension, which plain
        // Node resolution rejects. Let Vite resolve it instead.
        inline: ["next-intl"],
      },
    },
  },
});
