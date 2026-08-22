import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const localEnvironmentPath = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(localEnvironmentPath)) {
  process.loadEnvFile(localEnvironmentPath);
}

const { default: config } = await import("../app.config.mjs");

assert.equal(config.newArchEnabled, true, "New Architecture must remain enabled");
assert.equal(config.jsEngine, "hermes", "Hermes must remain enabled");
assert.equal(config.updates?.enabled, false, "OTA updates must stay disabled for the Spike");
assert.equal(config.extra?.mobileSpike?.productionEligible, false, "Spike must never be production eligible");
assert.equal(config.owner, "ido_pp", "Expo project owner must remain under the user-controlled account");
assert.deepEqual(config.platforms, ["ios", "android"], "Spike must stay scoped to iOS and Android");
assert.equal(config.plugins?.includes("expo-dev-client"), true, "expo-dev-client config plugin is required");
assert.equal(
  config.extra?.eas?.projectId,
  "b7b4e2c3-5330-4c89-9c80-45a7cecbdd90",
  "EAS project must stay linked to the user-owned isolated Spike project",
);
assert.equal(config.ios?.bundleIdentifier?.includes(".spike."), true, "iOS identifier must be isolated");
assert.equal(config.android?.package?.includes(".spike."), true, "Android identifier must be isolated");
assert.equal(config.ios?.bundleIdentifier, "com.fcztcx.spike.devbuild", "iOS identifier must not drift");
assert.equal(config.android?.package, "com.fcztcx.spike.devbuild", "Android identifier must not drift");

console.log("Development Build Spike config check passed; identifiers are present and isolated.");
