import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveMobileOidcConfiguration } from "../src/platform/auth/oidcContract.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const eas = JSON.parse(fs.readFileSync(path.join(root, "eas.json"), "utf8"));
const issuer = eas.build?.["internal-release"]?.env?.EXPO_PUBLIC_OIDC_ISSUER;
const configuration = resolveMobileOidcConfiguration({ issuer });

assert.equal(configuration.status, "configured", "internal-release must contain a safe OIDC issuer");

async function readJson(url, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: controller.signal,
    });
    assert.equal(response.ok, true, `${label} returned HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function requireProviderEndpoint(value, label) {
  assert.equal(typeof value, "string", `${label} is missing`);
  const url = new URL(value);
  assert.equal(url.protocol, "https:", `${label} must use HTTPS`);
  assert.equal(url.username, "", `${label} must not contain credentials`);
  assert.equal(url.password, "", `${label} must not contain credentials`);
  assert.equal(value.startsWith(`${configuration.issuer}/`), true, `${label} must belong to the configured issuer`);
  return value;
}

const discovery = await readJson(configuration.discoveryUrl, "OIDC discovery");
assert.equal(discovery.issuer, configuration.issuer, "OIDC issuer mismatch");

const authorizationEndpoint = requireProviderEndpoint(discovery.authorization_endpoint, "authorization_endpoint");
requireProviderEndpoint(discovery.token_endpoint, "token_endpoint");
requireProviderEndpoint(discovery.end_session_endpoint, "end_session_endpoint");
requireProviderEndpoint(discovery.revocation_endpoint, "revocation_endpoint");
const jwksUri = requireProviderEndpoint(discovery.jwks_uri, "jwks_uri");

assert.equal(discovery.response_types_supported?.includes("code"), true, "Authorization Code Flow is unavailable");
assert.equal(discovery.code_challenge_methods_supported?.includes("S256"), true, "PKCE S256 is unavailable");

const jwks = await readJson(jwksUri, "OIDC JWKS");
assert.equal(Array.isArray(jwks.keys), true, "JWKS keys are missing");
assert.equal(jwks.keys.length > 0, true, "JWKS contains no active signing key");
for (const key of jwks.keys) {
  assert.equal(typeof key?.kid, "string", "JWKS key is missing kid");
  assert.equal(typeof key?.kty, "string", "JWKS key is missing kty");
}

const authorizationUrl = new URL(authorizationEndpoint);
authorizationUrl.search = new URLSearchParams({
  response_type: configuration.responseType,
  client_id: configuration.clientId,
  redirect_uri: configuration.redirectUri,
  scope: "openid",
  state: "mobile-staging-verification",
  nonce: "mobile-staging-verification",
  code_challenge: "A".repeat(43),
  code_challenge_method: configuration.pkceMethod,
}).toString();

const authorizationResponse = await fetch(authorizationUrl, {
  headers: { Accept: "text/html" },
  redirect: "manual",
});
assert.equal(authorizationResponse.status, 200, `OIDC authorization entry returned HTTP ${authorizationResponse.status}`);

console.log(JSON.stringify({
  status: "verified",
  issuer: configuration.issuer,
  clientId: configuration.clientId,
  redirectUri: configuration.redirectUri,
  audience: configuration.audience,
  pkceMethod: configuration.pkceMethod,
  jwksKeyCount: jwks.keys.length,
}, null, 2));
