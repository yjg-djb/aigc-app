import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const policy = fs.readFileSync(path.join(root, "src/platform/auth/authPolicy.ts"), "utf8");
const sourceFiles = [
  "App.tsx",
  "src/platform/auth/authPolicy.ts",
  "src/platform/auth/credentialStore.ts",
  "src/platform/auth/pkceProbe.ts"
].map((file) => fs.readFileSync(path.join(root, file), "utf8")).join("\n");

test("identity remains blocked without a mobile public client", () => {
  assert.match(policy, /identityConfigured:\s*false/);
  assert.match(policy, /clientId:\s*null/);
  assert.match(policy, /issuer:\s*null/);
});

test("feature layer cannot bypass the auth adapter", () => {
  const app = fs.readFileSync(path.join(root, "App.tsx"), "utf8");
  assert.doesNotMatch(app, /from\s+["']expo-(?:auth-session|crypto|secure-store|web-browser)["']/);
});

test("the isolated Spike has no network, non-secure storage or secret logging", () => {
  assert.doesNotMatch(sourceFiles, /\bfetch\s*\(/);
  assert.doesNotMatch(sourceFiles, /AsyncStorage/);
  assert.doesNotMatch(sourceFiles, /console\.(?:log|info|warn|error|debug)/);
  assert.doesNotMatch(sourceFiles, /clientSecret\s*[:=]/);
});
