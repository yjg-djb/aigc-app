import { defineConfig } from "vitest/config";
export default defineConfig({test:{environment:"node",fileParallelism:false,maxWorkers:1,testTimeout:60000,hookTimeout:60000,
  include:["tests/integration/display-release-host-postgres.test.ts","tests/integration/display-account-erasure-postgres.test.ts",
    "tests/integration/wearable-slots-postgres.test.ts","tests/integration/vehicle-product-admission-postgres.test.ts"]}});
