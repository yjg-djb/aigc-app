import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = {
  MOBILE_IOS_BUNDLE_ID: "com.fcztcx.mobile",
  MOBILE_ANDROID_APPLICATION_ID: "com.fcztcx.mobile",
  MOBILE_APP_SCHEME: "fcztcx",
};
Object.assign(process.env, base, { MOBILE_ENV: "development" });
const { createConfig } = await import("../app.config.mjs");
const configs = ["development", "staging", "production"].map((environment) =>
  createConfig({ ...base, MOBILE_ENV: environment }),
);

assert.deepEqual(configs.map((config) => config.extra.publicRuntime.environment), ["development", "staging", "production"]);
for (const config of configs) {
  assert.equal(config.newArchEnabled, true);
  assert.equal(config.jsEngine, "hermes");
  assert.deepEqual(config.plugins, []);
  assert.deepEqual(config.extra.publicRuntime.nativeCapabilitiesEnabled, []);
  assert.equal(config.extra.eas.projectId, "e7b675bc-a14b-4ff1-9f91-4cfaf08562d3");
  assert.equal(config.ios.bundleIdentifier.includes(".spike."), false);
  assert.equal(config.android.package.includes(".spike."), false);
  const serialized = JSON.stringify(config).toLowerCase();
  for (const forbidden of ["clientsecret", "privatekey", "access_token", "refresh_token", "merchantkey"]) {
    assert.equal(serialized.includes(forbidden), false, `public config contains forbidden key: ${forbidden}`);
  }
}
assert.throws(() => createConfig({ ...base, MOBILE_ENV: "" }), /MOBILE_ENV must be one of/);
assert.throws(() => createConfig({ ...base, MOBILE_ENV: "production", MOBILE_IOS_BUNDLE_ID: "com.example.spike.mobile" }), /must not reuse/);
assert.equal(fs.existsSync(path.join(root, "ios")), false);
assert.equal(fs.existsSync(path.join(root, "android")), false);

const eas = JSON.parse(fs.readFileSync(path.join(root, "eas.json"), "utf8"));
const internalRelease = eas.build["internal-release"];
assert.equal(internalRelease.developmentClient, false);
assert.equal(internalRelease.distribution, "internal");
assert.equal(internalRelease.android.buildType, "apk");
assert.deepEqual(internalRelease.env, { ...base, MOBILE_ENV: "staging" });

const easIgnore = fs.readFileSync(path.join(root, ".easignore"), "utf8");
for (const excluded of ["spikes/", "node_modules/", ".pnpm-store/", ".local-tools/"]) {
  assert.equal(easIgnore.includes(excluded), true, `.easignore must exclude ${excluded}`);
}

console.log("Production mobile public configuration passed.");
