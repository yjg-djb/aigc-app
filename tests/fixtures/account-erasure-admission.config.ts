import {defineConfig} from 'vitest/config';
export default defineConfig({test:{environment:'node',fileParallelism:false,maxWorkers:1,hookTimeout:180000,testTimeout:60000,include:['tests/integration/account-erasure-admission-postgres.test.ts']}});
