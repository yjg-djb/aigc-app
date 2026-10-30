import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment:"node", include:["tests/unit/accountService.test.ts", "tests/unit/accountRoutes.test.ts", "tests/unit/accountRecentAuthentication.test.ts", "tests/unit/accountCommandValidation.test.ts", "tests/unit/accountExportPolicy.test.ts"] } });
