import { defineConfig } from "vitest/config";

// Database migration files use import.meta.url; these suites need native Node URLs.
export default defineConfig({
  esbuild: { tsconfigRaw: JSON.stringify({ compilerOptions: { target: "ES2023", useDefineForClassFields: true, verbatimModuleSyntax: true } }) },
  test: { name: "agent-app-progress", environment: "node", include: [
    "tests/unit/agent-app-progress.test.ts",
    "tests/unit/agent-delivery-timing.test.ts",
    "tests/unit/agent-confirmation-timing.test.ts",
    "tests/integration/agent-confirmation-postgres.test.ts",
    "tests/integration/agent-app-host-postgres.test.ts",
    "tests/integration/agent-app-progress-postgres.test.ts",
    "tests/integration/agent-app-runtime-postgres.test.ts",
  ] },
});
