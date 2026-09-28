import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: { tsconfigRaw: JSON.stringify({ compilerOptions: {
    target: "ES2023", useDefineForClassFields: true, verbatimModuleSyntax: true,
  } }) },
  test: { environment: "node", include: [
    "tests/unit/designer-reference-service.test.ts",
    "tests/integration/designer-reference-postgres.test.ts",
    "tests/integration/designer-reference-http-postgres.test.ts",
    "tests/integration/review-policy-drain-postgres.test.ts",
  ] },
});
