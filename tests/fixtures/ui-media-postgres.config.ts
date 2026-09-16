import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", fileParallelism: false,
  include: ["tests/integration/display-try-on-postgres.test.ts", "tests/integration/display-try-on-v2-postgres.test.ts"] } });
