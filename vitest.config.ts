import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@sbp/contracts": new URL("./packages/contracts/src/index.ts", import.meta.url).pathname,
      "@": new URL("./apps/web/src", import.meta.url).pathname,
    },
  },
  test: {
    environment: "node",
    include: ["packages/**/tests/**/*.test.ts", "apps/**/tests/**/*.test.ts"],
  },
});
