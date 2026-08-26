import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const policy = fs.readFileSync(path.join(root, "src/platform/auth/authPolicy.ts"), "utf8");
const packageManifest = fs.readFileSync(path.join(root, "package.json"), "utf8");
const androidEvidenceScript = fs.readFileSync(path.join(root, "scripts/android-device-evidence.ps1"), "utf8");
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
  const credentialStore = fs.readFileSync(path.join(root, "src/platform/auth/credentialStore.ts"), "utf8");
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
  assert.match(credentialStore, /SecureStore\.WHEN_UNLOCKED_THIS_DEVICE_ONLY/);
  assert.doesNotMatch(packageManifest, /(?:AsyncStorage|Sentry|Crashlytics|expo-file-system)/i);
});

test("the real-device probe covers code exchange, refresh, account verification, logout and revocation", () => {
  const app = fs.readFileSync(path.join(root, "App.tsx"), "utf8");
  const identityAdapter = fs.readFileSync(path.join(root, "src/platform/auth/identityProbe.ts"), "utf8");
  assert.match(identityAdapter, /new AuthRequest\(/);
  assert.match(identityAdapter, /CodeChallengeMethod\.S256/);
  assert.match(identityAdapter, /exchangeCodeAsync\(/);
  assert.match(identityAdapter, /refreshAsync\(/);
  assert.match(identityAdapter, /openAuthSessionAsync\(/);
  assert.match(identityAdapter, /revokeAsync\(/);
  assert.match(identityAdapter, /clearOidcSession\(/);
  assert.match(identityAdapter, /response\.status === 401 \|\| response\.status === 403/);
  assert.match(identityAdapter, /response\.headers\.get\("X-Request-Id"\)/);
  assert.match(identityAdapter, /账号接口缺少可审计 Request ID/);
  assert.match(app, /label="Request ID" value=\{identity\.requestId \?\? "尚无"\}/);
});

test("the Android evidence helper pins artifacts and keeps device evidence redacted", () => {
  assert.match(androidEvidenceScript, /Get-FileHash[^\n]+SHA256/);
  assert.match(androidEvidenceScript, /7EA1DC5AFA662A1BF0148EE442F51812148DE718809CCBD3953A627E77CDE38F/);
  assert.match(androidEvidenceScript, /B8340828779D7C48D29EBCB2F2C81AC5E1828176932E2CC7F5C65F7EBB9F61CC/);
  assert.match(androidEvidenceScript, /\$readyDevices\.Count -ne 1/);
  assert.match(androidEvidenceScript, /OtherPackageName/);
  assert.match(androidEvidenceScript, /Get-SerialFingerprint/);
  assert.match(androidEvidenceScript, /No raw device serial, token, credential, logcat, screenshot, or app-private storage was collected/);
  assert.doesNotMatch(androidEvidenceScript, /Invoke-Adb[\s\S]{0,160}@\("logcat"/);
});
