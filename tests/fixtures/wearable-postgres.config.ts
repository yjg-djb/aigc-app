import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", fileParallelism: false,
  include: ["tests/integration/wearable-slots-postgres.test.ts"] } });
