import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", fileParallelism: false, maxWorkers: 1,
  include: ["tests/integration/agent-output-review-rollback-postgres.test.ts"], testTimeout: 30000, hookTimeout: 90000 } });
