import {defineConfig} from "vitest/config";
export default defineConfig({test:{environment:"node",fileParallelism:false,maxWorkers:1,hookTimeout:180000,testTimeout:30000,include:["tests/integration/account-erasure-coordinator-postgres.test.ts","tests/unit/account-data-erasure-pipeline.test.ts"]}});
