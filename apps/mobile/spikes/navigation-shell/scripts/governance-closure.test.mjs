import assert from "node:assert/strict";
import test from "node:test";

import { createConfig } from "../app.config.mjs";
import { initializeRootShell } from "../src/platform/runtime/startupPolicy.ts";
import { evaluateLayout, SUPPORTED_WIDTHS } from "../src/shared/theme/layoutPolicy.ts";

const identifier = "com.fcztcx.spike.navigation";
const baseEnvironment = {
  MOBILE_SPIKE_IOS_BUNDLE_ID: identifier,
  MOBILE_SPIKE_ANDROID_APPLICATION_ID: identifier,
};

test("isolates public development, staging, release and production metadata", () => {
  const names = ["development", "staging-evidence", "release-evidence", "production-evidence"];
  const configs = names.map((name) => createConfig({ ...baseEnvironment, MOBILE_SPIKE_ENV: name }));
  assert.deepEqual(configs.map((config) => config.extra.mobileSpike.environment), names);
  assert.equal(configs[0].extra.mobileSpike.developmentClientEnabled, true);
  assert.equal(configs[0].plugins.includes("expo-dev-client"), true);
  for (const config of configs.slice(1)) {
    assert.equal(config.extra.mobileSpike.developmentClientEnabled, false);
    assert.equal(config.plugins.includes("expo-dev-client"), false);
  }
});

test("fails observably when public environment configuration is missing", () => {
  assert.throws(
    () => createConfig({ MOBILE_SPIKE_ENV: "production-evidence" }),
    /MOBILE_SPIKE_IOS_BUNDLE_ID is required/,
  );
  assert.throws(
    () => createConfig({ ...baseEnvironment, MOBILE_SPIKE_ENV: "unknown" }),
    /MOBILE_SPIKE_ENV must be one of/,
  );
});

test("keeps public config free of secret-shaped keys", () => {
  const config = createConfig({ ...baseEnvironment, MOBILE_SPIKE_ENV: "production-evidence" });
  const serialized = JSON.stringify(config).toLowerCase();
  for (const forbidden of ["clientsecret", "privatekey", "access_token", "refresh_token", "merchantkey"]) {
    assert.equal(serialized.includes(forbidden), false, `public config contains forbidden key: ${forbidden}`);
  }
});

test("releases splash and exposes configuration failure", async () => {
  let hidden = 0;
  const result = await initializeRootShell({
    prepare: async () => {},
    readConfig: () => { throw new Error("配置缺失"); },
    hideSplash: async () => { hidden += 1; },
  });
  assert.deepEqual(result, { status: "error", message: "配置缺失" });
  assert.equal(hidden, 1);
});

test("bounds slow initialization instead of leaving splash mounted", async () => {
  let hidden = 0;
  let scheduled;
  const resultPromise = initializeRootShell({
    prepare: () => new Promise(() => {}),
    readConfig: () => {},
    hideSplash: async () => { hidden += 1; },
    timeoutMs: 3000,
    schedule(callback) { scheduled = callback; return 1; },
    cancel() {},
  });
  scheduled();
  assert.deepEqual(await resultPromise, { status: "error", message: "启动初始化超时。" });
  assert.equal(hidden, 1);
});

test("covers width, keyboard and 200 percent font-scale matrix without global scaling", () => {
  for (const width of SUPPORTED_WIDTHS) {
    const result = evaluateLayout({
      width,
      height: 844,
      fontScale: 2,
      keyboardHeight: 320,
      insets: { top: 47, bottom: 34 },
    });
    assert.equal(result.supportedWidth, true);
    assert.equal(result.contentWidth > 0 && result.contentWidth <= 560, true);
    assert.equal(result.availableHeight > 0, true);
    assert.equal(result.requiresScrolling, true);
    assert.equal(result.touchTarget >= 44, true);
  }
});
