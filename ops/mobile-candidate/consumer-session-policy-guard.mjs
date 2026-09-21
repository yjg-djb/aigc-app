import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const policy = JSON.parse(readFileSync(new URL("./consumer-session-policy-20260919.json", import.meta.url), "utf8"));
const target = "ido-candidate-34bcd68236c945dcaa6c181b1d505867";
const excluded = ["master", "ido-store", "ido-platform"];
const beforeFields = { ssoSessionIdleTimeout: 300, ssoSessionMaxLifespan: 600, accessTokenLifespan: 60, revokeRefreshToken: true, refreshTokenMaxReuse: 0 };
const update = { ssoSessionIdleTimeout: 2592000, ssoSessionMaxLifespan: 7776000 };
const rollback = { ssoSessionIdleTimeout: 300, ssoSessionMaxLifespan: 600 };
const deny = code => { throw Object.assign(new Error(code), { code }); };
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (!record(value) || Object.getPrototypeOf(value) !== Object.prototype) return deny("SESSION_POLICY_INVALID_SNAPSHOT");
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}
const equal = (a, b) => canonical(a) === canonical(b);
const digest = value => createHash("sha256").update(canonical(value)).digest("hex");
function assertPolicy() {
  if (policy.status !== "approved-policy-not-applied" || policy.realm !== target || policy.approvedIdleDays !== 30 || policy.approvedMaximumDays !== 90
    || !equal(policy.expectedBefore, beforeFields) || !equal(policy.preserve, { accessTokenLifespan: 60, revokeRefreshToken: true, refreshTokenMaxReuse: 0 })
    || !equal(policy.operation, { method: "PUT", path: `/admin/realms/${target}`, body: update }) || !equal(policy.rollbackBody, rollback)
    || !equal(policy.excludedRealms, excluded)) deny("SESSION_POLICY_DEFINITION_CHANGED");
}

/** Input must be complete, freshly read realm representations and all client pages.
 * This offline guard cannot attest read freshness, pagination, maintenance ownership or approval.
 * It never opens a network connection, acquires credentials or executes the returned request.
 */
function capture(snapshot) {
  canonical(snapshot);
  if (!Array.isArray(snapshot) || snapshot.length !== 4) deny("SESSION_POLICY_REALM_SCOPE_INVALID");
  const captured = structuredClone(snapshot);
  const names = new Set();
  for (const entry of captured) {
    if (!record(entry) || !record(entry.realm) || ![target, ...excluded].includes(entry.realm.realm)
      || names.has(entry.realm.realm) || typeof entry.realm.id !== "string" || !entry.realm.id || !Array.isArray(entry.clients)) deny("SESSION_POLICY_REALM_SCOPE_INVALID");
    names.add(entry.realm.realm);
    if (entry.realm.attributes !== undefined && !record(entry.realm.attributes)) deny("SESSION_POLICY_INVALID_SNAPSHOT");
    const ids = new Set(), clientNames = new Set();
    for (const client of entry.clients) {
      if (!record(client) || typeof client.id !== "string" || !client.id || typeof client.clientId !== "string" || !client.clientId
        || ids.has(client.id) || clientNames.has(client.clientId)) deny("SESSION_POLICY_CLIENT_SNAPSHOT_INVALID");
      if (client.attributes !== undefined && !record(client.attributes)) deny("SESSION_POLICY_CLIENT_SNAPSHOT_INVALID");
      ids.add(client.id); clientNames.add(client.clientId);
    }
    entry.clients.sort((a, b) => a.id.localeCompare(b.id));
  }
  return captured.sort((a, b) => a.realm.realm.localeCompare(b.realm.realm));
}
function baseline(snapshot) {
  assertPolicy();
  const captured = capture(snapshot), consumer = captured.find(entry => entry.realm.realm === target);
  if (!consumer || consumer.realm.enabled !== true || Object.entries(beforeFields).some(([key, value]) => consumer.realm[key] !== value)) deny("SESSION_POLICY_BASELINE_CHANGED");
  if (!consumer.clients.some(client => client.clientId === "ido-mobile" && client.enabled === true)) deny("SESSION_POLICY_MOBILE_CLIENT_MISSING");
  // Real Keycloak returns numeric zero for these realm defaults: inherit SSO.
  // Reviewed via real pinned-image rehearsal and the official Sessions guide.
  // Preserve them verbatim; attributes and per-client overrides remain denied.
  for (const key of ["clientSessionIdleTimeout", "clientSessionMaxLifespan"]) {
    if (Object.hasOwn(consumer.realm, key) && consumer.realm[key] !== 0
      || Object.hasOwn(consumer.realm.attributes ?? {}, key)) deny("SESSION_POLICY_OVERRIDE_REQUIRES_REVIEW");
  }
  for (const client of consumer.clients) for (const key of ["client.session.idle.timeout", "client.session.max.lifespan", "access.token.lifespan"]) {
    if (Object.hasOwn(client.attributes ?? {}, key)) deny("SESSION_POLICY_OVERRIDE_REQUIRES_REVIEW");
  }
  return captured;
}
function request(body) { return Object.freeze({ method: "PUT", path: `/admin/realms/${target}`, body: Object.freeze({ ...body }) }); }
export function prepareConsumerSessionPolicy(snapshot) {
  const captured = baseline(snapshot);
  return Object.freeze({ status: "offline_review_ready", onlineApplied: false, maintenanceAuthorized: false,
    snapshotSha256: digest(captured), request: request(update) });
}
export function verifyConsumerSessionPolicyChange(before, after) {
  const original = baseline(before), expected = structuredClone(original), received = capture(after);
  Object.assign(expected.find(entry => entry.realm.realm === target).realm, update);
  if (!equal(expected, received)) deny("SESSION_POLICY_UNEXPECTED_CHANGE");
  return Object.freeze({ status: "supplied_readback_matches", onlineApplied: false, maintenanceAuthorized: false,
    beforeSha256: digest(original), afterSha256: digest(received), rollback: request(rollback) });
}
