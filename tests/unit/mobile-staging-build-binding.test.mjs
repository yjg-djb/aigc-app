import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { checkMobileStagingBuildBinding } from "../../scripts/check-mobile-staging-build-binding.mjs";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";

const binding = JSON.parse(await readFile(new URL("../../config/mobile-staging-candidate.json", import.meta.url), "utf8"));
const eas = JSON.parse(await readFile(new URL("../../apps/mobile/eas.json", import.meta.url), "utf8"));

for (const profile of ["development", "internal-release", "internal-video-android"]) {
  test(`${profile} preserves the candidate namespace through the real API client`, async () => {
    const configuration = checkMobileStagingBuildBinding(binding, eas)[profile];
    const requests = [];
    const client = createMobileApiClient({
      configuration: configuration.api,
      metadata: { platform: "android", version: "0.1.0" },
      fetchImplementation: async url => { requests.push(String(url)); return new Response(null, { status: 204 }); },
    });
    await client.request("/api/health", { auth: "none" });
    assert.deepEqual(requests, [`${binding.apiBaseUrl}/api/health`]);
    assert.equal(configuration.oidc.clientId, "ido-mobile");
    assert.equal(configuration.oidc.audience, "ido-app-api");
  });
  for (const [key, bad] of [
    ["EXPO_PUBLIC_API_BASE_URL", "https://staging.fcztcx.com/app-api"],
    ["EXPO_PUBLIC_OIDC_ISSUER", "https://staging.fcztcx.com/auth/realms/ido-staging"],
    ["MOBILE_APP_SCHEME", "fcztcx-spike"],
    ["EXPO_PUBLIC_MOBILE_ENV", "production"],
    ["EXPO_PUBLIC_MOBILE_ENV", undefined],
  ]) {
    test(`${profile} rejects ${key} drift independently`, () => {
      const changed = structuredClone(eas);
      changed.build[profile].env[key] = bad;
      assert.throws(() => checkMobileStagingBuildBinding(binding, changed), /drift/u);
    });
  }
}
test("a new candidate execution cannot silently reuse the previous realm", () => {
  assert.throws(() => checkMobileStagingBuildBinding({ ...binding, executionId: "0".repeat(32) }, eas));
});
test("an unreviewed server schema or changed public client is rejected", () => {
  assert.throws(() => checkMobileStagingBuildBinding({ ...binding, expectedRuntime: { ...binding.expectedRuntime, schemaVersion: "unreviewed" } }, eas));
  assert.throws(() => checkMobileStagingBuildBinding({ ...binding, oidcClientId: "another-client" }, eas));
});
