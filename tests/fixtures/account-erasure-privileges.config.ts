import {defineConfig} from 'vitest/config';
export default defineConfig({test:{environment:'node',fileParallelism:false,maxWorkers:1,hookTimeout:30000,testTimeout:15000,include:['tests/integration/account-erasure-privileges-postgres.test.ts']}});
