import { defineConfig } from "vitest/config";

export const agentAppClientEntries = ["tests/unit/agent-app-client.test.ts", "tests/unit/agent-app-images.test.ts", "tests/integration/agent-app-python-e2e-postgres.test.ts"];
export default defineConfig({
  // These contracts import the real, pure TypeScript mobile network layer. They need
  // neither Expo nor a native runtime; strict tsc validation is a separate check.
  esbuild: { tsconfigRaw: JSON.stringify({ compilerOptions: { target: "ES2023", useDefineForClassFields: true, verbatimModuleSyntax: true } }) },
  test: { name: "agent-app-client", environment: "node", include: agentAppClientEntries },
});
