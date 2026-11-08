import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", include: ["tests/unit/vehicle-product-preparation.test.ts", "tests/unit/vehicle-product-artifact.test.ts", "tests/unit/vehicle-product-capability.test.ts", "tests/unit/vehicle-product-submission.test.ts"] } });
