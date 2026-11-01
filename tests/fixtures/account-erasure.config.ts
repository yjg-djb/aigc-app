import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", include: ["tests/unit/account-erasure.test.ts", "tests/integration/account-erasure-postgres.test.ts", "ops/legal-policy-20261101/preview-check.mjs"], testTimeout: 15_000, hookTimeout: 60_000 } });
