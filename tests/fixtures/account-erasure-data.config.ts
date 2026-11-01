import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", fileParallelism: false, maxWorkers: 1,
  include: ["tests/integration/account-photo-erasure-postgres.test.ts", "tests/integration/account-erasure-visibility-postgres.test.ts",
    "tests/integration/viewing-history-postgres.test.ts", "tests/integration/content-recommendation-postgres.test.ts", "tests/integration/public-content-entity-postgres.test.ts",
    "tests/integration/management-account-domains-postgres.test.ts"],
  testTimeout: 30_000, hookTimeout: 120_000 } });
