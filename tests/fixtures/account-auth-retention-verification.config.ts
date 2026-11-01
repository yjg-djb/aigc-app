import { defineConfig } from "vitest/config";
export default defineConfig({test:{environment:'node',fileParallelism:false,maxWorkers:1,testTimeout:30000,include:['tests/unit/mobile-auth-retention-worker.test.ts','tests/integration/mobile-native-auth-postgres.test.ts']}});
