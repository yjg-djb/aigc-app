import { defineConfig } from "vitest/config";
// The account suite imports SQL migrations that require native Node file URLs.
export default defineConfig({ test: { environment:"node", include:["tests/integration/account-postgres.test.ts"], fileParallelism:false } });
