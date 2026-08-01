import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(
  resolve(process.cwd(), ".github/workflows/quality-gate.yml"),
  "utf8",
);
const packageJson = JSON.parse(readFileSync(
  resolve(process.cwd(), "package.json"),
  "utf8",
));
const nodeVersion = readFileSync(
  resolve(process.cwd(), ".node-version"),
  "utf8",
).trim();

describe("CI quality gate", () => {
  it("pins the runtime and every external action to immutable versions", () => {
    expect(nodeVersion).toBe("24.14.0");
    expect(packageJson.packageManager).toBe("pnpm@11.9.0");
    expect(packageJson.engines).toEqual({
      node: ">=24.14.0 <25",
      pnpm: "11.9.0",
    });

    const actionReferences = [...workflow.matchAll(/uses:\s+([^\s#]+)/g)]
      .map(match => match[1]);
    expect(actionReferences).toHaveLength(4);
    expect(actionReferences.every(reference => (
      /@[a-f0-9]{40}$/.test(reference)
    ))).toBe(true);
  });

  it("uses a read-only pull-request-safe workflow and the committed lockfile", () => {
    expect(workflow).toContain("pull_request:");
    expect(workflow).not.toContain("pull_request_target:");
    expect(workflow).toMatch(/permissions:\s+contents:\s+read/);
    expect(workflow).toContain("pnpm install --frozen-lockfile");
    expect(workflow).not.toMatch(/\b(SUPABASE|OPENAI|ARK|DOUBAO)_[A-Z_]*\b/);
  });

  it("runs every required gate and retains Playwright failure evidence", () => {
    for (const command of [
      "pnpm exec supabase start",
      "pnpm run verify:supabase-types",
      "pnpm exec supabase stop --no-backup",
      "pnpm run typecheck",
      "pnpm run lint",
      "pnpm run test:unit",
      "pnpm run build",
      "pnpm exec playwright install --with-deps chromium",
      "pnpm run test:e2e",
    ]) {
      expect(workflow).toContain(command);
    }
    expect(workflow).toContain("if: failure()");
    expect(workflow).toContain("test-results/");
    expect(workflow).toContain("retention-days: 7");
  });
});
