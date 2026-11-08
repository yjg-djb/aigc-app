import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", fileParallelism: false, maxWorkers: 1, hookTimeout: 60000,
  include: ["tests/integration/display-product-ledger-postgres.test.ts"] } });
