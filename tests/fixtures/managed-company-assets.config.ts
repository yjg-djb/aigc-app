import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", fileParallelism: false,
  include: ["tests/integration/agent-company-assets-postgres.test.ts", "tests/integration/agent-app-media-postgres.test.ts"] } });
