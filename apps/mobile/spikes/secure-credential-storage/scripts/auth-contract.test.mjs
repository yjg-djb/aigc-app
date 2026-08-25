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
  "src/platform/auth/identityProbe.ts",
  "src/platform/auth/pkceProbe.ts"
].map((file) => fs.readFileSync(path.join(root, file), "utf8")).join("\n");

test("uses only the approved staging public client and exact PKCE redirect", () => {
  assert.match(policy, /identityConfigured:\s*true/);
  assert.match(policy, /clientId:\s*"ido-mobile"/);
  assert.match(policy, /issuer:\s*"https:\/\/staging\.fcztcx\.com\/auth\/realms\/ido-staging"/);
  assert.match(policy, /audience:\s*"ido-app-api"/);
  assert.match(policy, /redirectUri:\s*"fcztcx:\/\/oauth\/callback"/);
  assert.match(policy, /pkceMethod:\s*"S256"/);
});

test("feature layer cannot bypass the auth adapter", () => {
  const app = fs.readFileSync(path.join(root, "App.tsx"), "utf8");
  assert.doesNotMatch(app, /from\s+["']expo-(?:auth-session|crypto|secure-store|web-browser)["']/);
  assert.doesNotMatch(app, /\bfetch\s*\(/);
  assert.doesNotMatch(app, /accessToken|refreshToken|idToken/);
});

test("the isolated Spike keeps credentials secure and network access inside the adapter", () => {
  const identityAdapter = fs.readFileSync(path.join(root, "src/platform/auth/identityProbe.ts"), "utf8");
  const nonNetworkSources = [
    "App.tsx",
    "src/platform/auth/authPolicy.ts",
    "src/platform/auth/credentialStore.ts",
    "src/platform/auth/pkceProbe.ts"
  ].map((file) => fs.readFileSync(path.join(root, file), "utf8")).join("\n");

  assert.doesNotMatch(nonNetworkSources, /\bfetch\s*\(/);
  assert.match(identityAdapter, /\/api\/account/);
  assert.match(identityAdapter, /Authorization:\s*`Bearer \$\{accessToken\}`/);
  assert.doesNotMatch(sourceFiles, /AsyncStorage/);
  assert.doesNotMatch(sourceFiles, /console\.(?:log|info|warn|error|debug)/);
  assert.doesNotMatch(sourceFiles, /clientSecret\s*[:=]/);
});

test("the real-device probe covers code exchange, refresh, account verification, logout and revocation", () => {
  const identityAdapter = fs.readFileSync(path.join(root, "src/platform/auth/identityProbe.ts"), "utf8");
  assert.match(identityAdapter, /new AuthRequest\(/);
  assert.match(identityAdapter, /CodeChallengeMethod\.S256/);
  assert.match(identityAdapter, /exchangeCodeAsync\(/);
  assert.match(identityAdapter, /refreshAsync\(/);
  assert.match(identityAdapter, /openAuthSessionAsync\(/);
  assert.match(identityAdapter, /revokeAsync\(/);
  assert.match(identityAdapter, /clearOidcSession\(/);
  assert.match(identityAdapter, /response\.status === 401 \|\| response\.status === 403/);
});
