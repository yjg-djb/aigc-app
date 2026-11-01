import { defineConfig } from "vitest/config";
export default defineConfig({test:{environment:"node",fileParallelism:false,maxWorkers:1,testTimeout:30_000,hookTimeout:120_000,
 include:["tests/integration/account-artifact-postgres.test.ts","tests/integration/creative-material-postgres.test.ts","tests/unit/creative-material-storage.test.ts","tests/unit/creative-material-contract.test.ts","tests/unit/oss-private-result-storage.test.ts"]}});
