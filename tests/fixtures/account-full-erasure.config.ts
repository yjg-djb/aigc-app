import { defineConfig } from "vitest/config";
export default defineConfig({test:{environment:"node",fileParallelism:false,maxWorkers:1,include:["tests/unit/account-full-erasure-shape.test.ts"]}});
