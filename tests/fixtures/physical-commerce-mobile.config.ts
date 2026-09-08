import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
  resolve: { alias: { "react-native": fileURLToPath(new URL("../../apps/mobile/tests/native-test-boundary.tsx", import.meta.url)), react: fileURLToPath(new URL("../../node_modules/react", import.meta.url)) } },
  esbuild: { jsx: "automatic" },
  test: { environment: "jsdom", include: ["apps/mobile/tests/physical-commerce-mobile-postgres.test.tsx"], setupFiles: ["./tests/setup.ts"], testTimeout: 15000 },
});
