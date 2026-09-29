import { defineConfig } from "vitest/config";

// Source migrations use native import.meta.url; this suite runs in Node.
export default defineConfig({
  esbuild: { tsconfigRaw: JSON.stringify({ compilerOptions: { target: "ES2023", useDefineForClassFields: true, verbatimModuleSyntax: true } }) },
  test: { name: "try-on-source-regression", environment: "node", include: [
    "tests/integration/try-on-work-order-postgres.test.ts",
    "tests/integration/display-try-on-postgres.test.ts",
    "tests/unit/try-on-source-grant.test.ts",
    "tests/unit/try-on-media-routes.test.ts",
    "tests/unit/displayTryOn.test.ts",
  ] },
});
