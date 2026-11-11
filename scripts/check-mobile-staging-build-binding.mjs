import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveMobileApiConfiguration } from "../apps/mobile/src/shared/config/mobileRuntime.ts";
import { resolveMobileOidcConfiguration } from "../apps/mobile/src/platform/auth/oidcContract.ts";
import { MOBILE_RUNTIME_COMPATIBILITY, MOBILE_SUPPORTED_DATABASE_SCHEMA_VERSIONS } from "../apps/mobile/src/shared/api/runtimeCompatibility.ts";

// Repository gate only. The deployment binding is not imported into the App bundle.
export function checkMobileStagingBuildBinding(binding, eas) {
  assert.equal(binding.format, "ido-mobile-staging-candidate-binding-v1");
  assert.match(binding.executionId, /^[a-f0-9]{32}$/u);
  assert.equal(binding.publicOrigin, "https://staging.fcztcx.com");
  assert.equal(binding.apiBaseUrl, `${binding.publicOrigin}/mobile-candidate/app-api`);
  assert.equal(binding.oidcIssuer, `${binding.publicOrigin}/mobile-candidate/auth/realms/ido-candidate-${binding.executionId}`);
  assert.equal(binding.expectedRuntime.apiContractVersion, MOBILE_RUNTIME_COMPATIBILITY.apiContractVersion);
  assert.ok(MOBILE_SUPPORTED_DATABASE_SCHEMA_VERSIONS.includes(binding.expectedRuntime.schemaVersion), "candidate schema is not reviewed by the client");
  const resolved = {};
  for (const name of ["development", "internal-release", "internal-video-android"]) {
    const env = eas.build[name].env;
    assert.equal(env.MOBILE_ENV, "staging", `${name}: environment`);
    assert.equal(env.EXPO_PUBLIC_MOBILE_ENV, env.MOBILE_ENV, `${name}: public build purpose drift`);
    assert.equal(env.EXPO_PUBLIC_API_BASE_URL, binding.apiBaseUrl, `${name}: candidate API drift`);
    assert.equal(env.EXPO_PUBLIC_OIDC_ISSUER, binding.oidcIssuer, `${name}: candidate issuer drift`);
    assert.equal(env.MOBILE_ANDROID_APPLICATION_ID, binding.androidApplicationId, `${name}: Android identity drift`);
    assert.equal(env.MOBILE_IOS_BUNDLE_ID, binding.androidApplicationId, `${name}: iOS identity drift`);
    assert.equal(env.MOBILE_APP_SCHEME, binding.appScheme, `${name}: callback scheme drift`);
    const api = resolveMobileApiConfiguration({ apiBaseUrl: env.EXPO_PUBLIC_API_BASE_URL, apiTimeoutMs: env.EXPO_PUBLIC_API_TIMEOUT_MS });
    const oidc = resolveMobileOidcConfiguration({ issuer: env.EXPO_PUBLIC_OIDC_ISSUER });
    assert.equal(api.status, "configured");
    assert.equal(api.baseUrl, binding.apiBaseUrl);
    assert.equal(api.timeoutMs, 12_000);
    assert.equal(oidc.status, "configured");
    assert.equal(oidc.issuer, binding.oidcIssuer);
    assert.equal(oidc.discoveryUrl, `${binding.oidcIssuer}/.well-known/openid-configuration`);
    assert.equal(oidc.clientId, binding.oidcClientId);
    assert.equal(oidc.redirectUri, `${binding.appScheme}://oauth/callback`);
    assert.equal(oidc.publicClient, true);
    assert.equal(oidc.pkceMethod, "S256");
    resolved[name] = { api, oidc };
  }
  return resolved;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const readJson = async file => JSON.parse(await readFile(new URL(file, import.meta.url), "utf8"));
  checkMobileStagingBuildBinding(await readJson("../config/mobile-staging-candidate.json"), await readJson("../apps/mobile/eas.json"));
  console.log("Mobile profiles match the candidate binding and reviewed runtime contracts (offline; not deployment evidence).");
}
