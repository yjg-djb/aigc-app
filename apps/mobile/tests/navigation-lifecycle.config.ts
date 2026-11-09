import { configDefaults, defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Exercise the actual mobile TSX/hooks with the repository's installed DOM test renderer.
// Native SDKs are replaced only at their platform boundary; this is not device evidence.
export default defineConfig({
  resolve: { alias: {
    "react-native": fileURLToPath(new URL("./native-test-boundary.tsx", import.meta.url)),
    react: fileURLToPath(new URL("../../../node_modules/react", import.meta.url)),
  } },
  esbuild: { jsx: "automatic" },
  test: { environment: "jsdom", include: ["apps/mobile/tests/*.test.tsx"], setupFiles: ["apps/mobile/tests/memory-caches.setup.ts"],
    // Registered once through the root PostgreSQL project and its discoverable .ts entry.
    exclude: [...configDefaults.exclude, "apps/mobile/tests/physical-commerce-mobile-postgres.test.tsx"], fileParallelism: false },
});
