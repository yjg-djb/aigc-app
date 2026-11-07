import { defineConfig } from "vitest/config";

// PostgreSQL migrations read sibling SQL via native import.meta.url, not a DOM URL.
export default defineConfig({
  esbuild: { tsconfigRaw: JSON.stringify({ compilerOptions: { target: "ES2023", useDefineForClassFields: true, verbatimModuleSyntax: true } }) },
  test: { environment: "node", fileParallelism: false, include: [
    "tests/integration/message-business-chain-postgres.test.ts",
    "tests/integration/message-center-postgres.test.ts",
    "tests/integration/content-community-postgres.test.ts",
    "tests/integration/content-mutation-receipt-postgres.test.ts",
    "tests/integration/notification-postgres.test.ts",
    "tests/integration/after-sales-settlement-postgres.test.ts",
    "tests/unit/message-center.test.ts",
  ] },
});
