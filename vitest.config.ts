import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@sbp/contracts": new URL("./packages/contracts/src/index.ts", import.meta.url).pathname,
      "@sbp/core/brand": new URL("./packages/core/src/brand.ts", import.meta.url).pathname,
      "@sbp/core": new URL("./packages/core/src/index.ts", import.meta.url).pathname,
      "@sbp/database": new URL("./packages/database/src/index.ts", import.meta.url).pathname,
      "@sbp/database/sqlite": new URL("./packages/database/src/sqlite.ts", import.meta.url)
        .pathname,
      "@sbp/permissions": new URL("./packages/permissions/src/index.ts", import.meta.url).pathname,
      "@sbp/auth": new URL("./packages/auth/src/index.ts", import.meta.url).pathname,
      "@": new URL("./apps/web/src", import.meta.url).pathname,
    },
  },
  test: {
    environment: "node",
    include: ["packages/**/tests/**/*.test.ts", "apps/**/tests/**/*.test.ts"],
  },
});
