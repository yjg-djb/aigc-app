// @vitest-environment node
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint({ cwd: fileURLToPath(new URL("../../", import.meta.url)) });
const loginScript = "ops/mobile-login-theme/ido-consumer/login/resources/js/ido-login.js";

describe("repository lint coverage", () => {
  it.each(["ts", "mts", "cts"])("checks unsafe declarations in server .%s files", async extension => {
    const filePath = `server/api/quality-probe.d.${extension}`;
    expect(await eslint.isPathIgnored(filePath)).toBe(false);
    const [result] = await eslint.lintText("// @ts-ignore\nexport type Unsafe = any;\n", { filePath });
    expect(result.errorCount).toBe(2);
    expect(result.messages.map(message => message.ruleId).sort()).toEqual([
      "@typescript-eslint/ban-ts-comment", "@typescript-eslint/no-explicit-any",
    ]);
  });

  it.each([
    "src/app/features/quality-probe.tsx", "apps/mobile/src/features/quality-probe.tsx",
    "tests/unit/quality-probe.test.ts", "scripts/quality-probe.d.mts",
    "apps/mobile/config/quality-probe.d.cts",
  ])("keeps checking source and tests at %s", async filePath => {
    expect(await eslint.isPathIgnored(filePath)).toBe(false);
    const [result] = await eslint.lintText("// @ts-ignore\nexport const qualityProbe = 1;\n", { filePath });
    expect(result.messages.some(message => message.ruleId === "@typescript-eslint/ban-ts-comment" && message.severity === 2)).toBe(true);
  });

  it.each([".tmp/quality-probe.ts", ".pytest_cache/quality-probe.js", "ops/tool/.pytest_cache/quality-probe.js"])(
    "ignores generated local data at %s", async filePath => {
      expect(await eslint.isPathIgnored(filePath)).toBe(true);
    },
  );

  it("parses existing Node JSON import attributes without executing app configuration", async () => {
    const [result] = await eslint.lintText("import input from './input.json' with { type: 'json' };\nexport default input;\n", {
      filePath: "apps/mobile/spikes/alipay-app-sdk/app.config.mjs",
    });
    expect(result.messages).toEqual([]);
  });

  it("uses browser globals only for the login theme", async () => {
    const [browser] = await eslint.lintText("document.getElementById('form');\nprocess.cwd();\n", { filePath: loginScript });
    expect(browser.messages.map(message => [message.ruleId, message.message])).toEqual([
      ["no-undef", "'process' is not defined."],
    ]);
    const [server] = await eslint.lintText("process.cwd();\ndocument.getElementById('form');\n", { filePath: "scripts/quality-probe.mjs" });
    expect(server.messages.map(message => [message.ruleId, message.message])).toEqual([
      ["no-undef", "'document' is not defined."],
    ]);
  });
});
