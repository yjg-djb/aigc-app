import {defineConfig} from 'vitest/config';
export default defineConfig({test:{environment:'node',fileParallelism:false,maxWorkers:1,testTimeout:60000,hookTimeout:60000,include:['tests/integration/unified-release-sql-postgres.test.ts']}});
