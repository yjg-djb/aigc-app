import { defineConfig } from "vitest/config";

// Explicit local PostgreSQL fixture; no browser, mobile build or provider call.
export default defineConfig({
  esbuild: { tsconfigRaw: JSON.stringify({ compilerOptions: {
    target: "ES2023", useDefineForClassFields: true, verbatimModuleSyntax: true,
  } }) },
  test: {
    environment: "node",
    include: [
      "tests/integration/saved-work-rollout-postgres.test.ts",
      "tests/integration/saved-work-retention-postgres.test.ts",
    ],
    testTimeout: 30000,
  },
});
