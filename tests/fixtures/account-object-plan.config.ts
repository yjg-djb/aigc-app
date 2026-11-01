import { defineConfig } from "vitest/config";
export default defineConfig({test:{environment:"node",fileParallelism:false,maxWorkers:1,testTimeout:30000,hookTimeout:120000,include:["tests/unit/account-erasure-object-plan-service.test.ts","tests/unit/account-data-erasure-pipeline.test.ts","tests/integration/account-auxiliary-erasure-postgres.test.ts"]}});
