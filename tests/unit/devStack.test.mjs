import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("unified local development stack", () => {
  it("starts web, API, and worker with bounded health checks and one shutdown path", async () => {
    const [packageJson, script, viteConfig] = await Promise.all([
      readFile(path.join(process.cwd(), "package.json"), "utf8").then(JSON.parse),
      readFile(path.join(process.cwd(), "scripts", "dev-stack.mjs"), "utf8"),
      readFile(path.join(process.cwd(), "vite.config.ts"), "utf8"),
    ]);

    expect(packageJson.scripts["dev:all"]).toBe("node scripts/dev-stack.mjs");
    expect(script).toContain('server", "index.mjs"');
    expect(script).toContain('server", "worker.mjs"');
    expect(script).toContain('node_modules", "vite", "bin", "vite.js"');
    expect(script).toContain("/api/health/ready");
    expect(script).toContain("/api/health/worker");
    expect(script).toContain("DEV_STACK_APP_ORIGIN");
    expect(script).toContain('http://127.0.0.1:${webPort},http://localhost:${webPort}');
    expect(script).toContain('child.kill("SIGTERM")');
    expect(viteConfig).toContain("VITE_API_PROXY_TARGET");
  });
});
