import { defineConfig } from "vitest/config";
// Server migration modules require native import.meta.url rather than jsdom URLs.
export default defineConfig({ test: { environment: "node", fileParallelism: false,
  include: ["tests/integration/agent-output-review-postgres.test.ts",
      "tests/integration/agent-output-review-host-postgres.test.ts", "tests/integration/agent-app-failure-postgres.test.ts", "tests/integration/agent-safety-review-postgres.test.ts"] } });
