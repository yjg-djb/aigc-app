import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", fileParallelism: false, maxWorkers: 1, hookTimeout: 60000,
  testTimeout: 30000, include: ["tests/integration/display-account-erasure-postgres.test.ts"] } });
