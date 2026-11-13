import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { isolatedProcessEnvironment } from "../../../scripts/postgres-verification-policy.ts";

test("approved Expo SDK passes all 37 isolated OIDC candidate lifecycle and password-action cases", { timeout: 30000 }, async () => {
  const installed = JSON.parse(await readFile(new URL("../node_modules/expo-auth-session/package.json", import.meta.url), "utf8"));
  assert.equal(installed.version, "57.0.6", "Candidate evidence must use the approved installed SDK version");
  const run = promisify(execFile);
  // Separate process keeps test module hooks, native stubs and logical transport out of other contracts.
  const result = await run(process.execPath, ["--test", "--test-reporter=tap", fileURLToPath(new URL("./oidc-adapter-candidate.test.mjs", import.meta.url))], {
    env: { ...isolatedProcessEnvironment(process.env), NODE_ENV: "test" }, timeout: 25000, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
  });
  assert.match(result.stdout, /# tests 37\b/u); assert.match(result.stdout, /# pass 37\b/u);
  assert.match(result.stdout, /# fail 0\b/u); assert.match(result.stdout, /# skipped 0\b/u);
});
