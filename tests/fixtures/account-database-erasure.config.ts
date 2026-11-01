import { defineConfig } from "vitest/config";
export default defineConfig({test:{environment:"node",fileParallelism:false,maxWorkers:1,testTimeout:30000,hookTimeout:120000,include:["tests/integration/account-database-erasure-postgres.test.ts"]}});
