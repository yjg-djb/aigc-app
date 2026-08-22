import assert from "node:assert/strict";
import test from "node:test";

import { PRODUCT_ENTRIES } from "../src/platform/navigation/contract.ts";
import { unavailableCapability } from "../src/platform/runtime/capabilityResult.ts";

test("preserves the approved five-entry product contract", () => {
  assert.deepEqual(PRODUCT_ENTRIES.map(({ label }) => label), ["首页", "创作", "展示", "市场", "我的"]);
  assert.deepEqual(PRODUCT_ENTRIES.map(({ key }) => key), ["discover", "create", "studio", "market", "profile"]);
});

test("unapproved native capabilities fail visibly instead of returning mock success", () => {
  assert.deepEqual(unavailableCapability("auth", "registry-not-approved"), {
    status: "unavailable",
    capability: "auth",
    reason: "registry-not-approved",
  });
});
