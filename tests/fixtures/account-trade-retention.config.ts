import { defineConfig } from "vitest/config";
export default defineConfig({test:{environment:"node",fileParallelism:false,maxWorkers:1,testTimeout:30000,hookTimeout:120000,include:["tests/unit/account-retained-copy-verifier.test.ts","tests/unit/account-retention-expiry.test.ts","tests/integration/account-trade-retention-postgres.test.ts"]}});
