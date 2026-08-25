import assert from "node:assert/strict";

const expectedContractVersion = "1.0.0";
const timeoutMs = 12_000;
const input = process.argv[2] ?? process.env.IDO_AGENT_STAGING_BASE_URL;

assert.ok(input, "Provide the Agent staging API base URL as the first argument or IDO_AGENT_STAGING_BASE_URL.");

const baseUrl = new URL(input);
assert.equal(baseUrl.protocol, "https:", "Agent staging verification requires HTTPS.");
assert.equal(baseUrl.username, "", "Agent staging URL must not contain credentials.");
assert.equal(baseUrl.password, "", "Agent staging URL must not contain credentials.");
baseUrl.pathname = baseUrl.pathname.replace(/\/$/u, "");

async function getJson(pathname) {
  const response = await fetch(new URL(`${baseUrl.pathname}${pathname}`, baseUrl), {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  assert.equal(response.status, 200, `${pathname} returned HTTP ${response.status}.`);
  return response.json();
}

const [live, ready, manifest, schemas] = await Promise.all([
  getJson("/health/live"),
  getJson("/health/ready"),
  getJson("/mobile-contract/manifest"),
  getJson("/mobile-contract/schemas"),
]);

assert.equal(live.status, "ok", "Agent liveness is not healthy.");
assert.equal(ready.status, "ok", "Agent readiness is not healthy.");
assert.ok(Array.isArray(ready.dependencies), "Agent readiness dependencies are missing.");
for (const dependency of ready.dependencies) {
  assert.equal(dependency?.status, "ok", `Agent dependency ${String(dependency?.name)} is not healthy.`);
}

assert.equal(manifest.contract_version, expectedContractVersion, "Unexpected Agent contract version.");
assert.equal(manifest.release_scope, "pre_integration_only", "Agent release scope changed; review the mobile gate.");
assert.equal(manifest.real_user_traffic_allowed, false, "Real-user traffic flag changed; perform a release review.");
assert.equal(manifest.capabilities?.production_available, false, "Production capability flag changed; perform a release review.");
assert.deepEqual(manifest.capabilities?.app_ready_category_ids, [], "APP_READY categories changed; perform category acceptance.");
assert.equal(schemas.contract_version, expectedContractVersion, "Agent schema bundle version mismatch.");

for (const key of [
  "create_task_request",
  "confirm_design_request",
  "cancel_task_request",
  "resume_task_request",
  "task_snapshot",
]) {
  assert.ok(schemas[key], `Agent schema bundle is missing ${key}.`);
}

console.log(JSON.stringify({
  status: "verified",
  contractVersion: manifest.contract_version,
  releaseScope: manifest.release_scope,
  realUserTrafficAllowed: manifest.real_user_traffic_allowed,
  productionAvailable: manifest.capabilities.production_available,
  appReadyCategoryCount: manifest.capabilities.app_ready_category_ids.length,
  dependencies: ready.dependencies.map((dependency) => dependency.name),
}, null, 2));
