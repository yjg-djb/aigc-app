import { defineConfig } from "vitest/config";
export default defineConfig({test:{environment:"node",fileParallelism:false,maxWorkers:1,testTimeout:30000,
 include:["tests/unit/account-erasure.test.ts","tests/unit/account-erasure-restore.test.ts"]}});
