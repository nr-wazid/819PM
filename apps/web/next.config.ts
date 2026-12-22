import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { NextConfig } from "next";

const root = resolve(import.meta.dirname, "../..");

const includedPaths = [
  "package.json",
  "bun.lock",
  "tsconfig.json",
  "apps/web/package.json",
  "apps/web/next.config.ts",
  "apps/web/tsconfig.json",
  "apps/web/src",
  "apps/web/app",
  "packages/contracts/package.json",
  "packages/contracts/src",
];

function addPath(hash: ReturnType<typeof createHash>, path: string): void {
  const stats = statSync(path);
  if (stats.isDirectory()) {
    for (const entry of readdirSync(path).sort()) {
      addPath(hash, join(path, entry));
    }
    return;
  }
  hash.update(relative(root, path));
  hash.update("\0");
  hash.update(readFileSync(path));
  hash.update("\0");
}

const sourceHash = createHash("sha256");
for (const path of includedPaths) {
  addPath(sourceHash, join(root, path));
}
const buildId = sourceHash.digest("hex").slice(0, 24);

const nextConfig: NextConfig = {
  poweredByHeader: false,
  transpilePackages: [
    "@sbp/contracts",
    "@sbp/core",
    "@sbp/database",
    "@sbp/permissions",
    "@sbp/auth",
  ],
  generateBuildId: async () => buildId,
};

export default nextConfig;
