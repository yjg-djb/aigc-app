import { defineConfig } from "vitest/config";
export default defineConfig({test:{environment:"node",fileParallelism:false,maxWorkers:1,testTimeout:30_000,hookTimeout:120_000,
 include:["tests/integration/account-purchase-erasure-postgres.test.ts","tests/integration/account-personal-data-postgres.test.ts","tests/unit/account-purchase-copy-storage.test.ts","tests/unit/oss-private-result-storage.test.ts"]}});
