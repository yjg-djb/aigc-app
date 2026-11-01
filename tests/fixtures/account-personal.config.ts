import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", fileParallelism: false, maxWorkers: 1,
  testTimeout: 30_000, hookTimeout: 120_000, include: ["tests/integration/account-personal-data-postgres.test.ts"] } });
