import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    server: {
      deps: {
        // next-intl's ESM imports "next/server" without an extension, which plain
        // Node resolution rejects. Let Vite resolve it instead.
        inline: ["next-intl"],
      },
    },
  },
});