import { syntheticSessionProvider } from "./synthetic-session-provider.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createAccountWriteScope } from "../src/shared/account/accountWriteScope.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";

const binding = "synthetic-account-write-a", key = "a9000000-0000-4000-8000-000000000001";
const profile = { display_name: "合成账号", bio: "说明", avatar_url: null, version: 2, account_status: "active", updated_at: "2026-09-06T00:00:00Z" };
const preferences = { auto_save_creations: true, publish_public_by_default: false, personalized_recommendations: false, analytics_consent: false, discoverable_profile: true, version: 2, updated_at: "2026-09-06T00:00:00Z" };
const account = { profile, preferences, exports: [], deletion: null };
const profileInput = { displayName: "合成账号", bio: "说明", avatarUrl: "", expectedVersion: 1, idempotencyKey: key };
const preferencesInput = { autoSaveCreations: true, publishPublicByDefault: false, personalizedRecommendations: false, analyticsConsent: false, discoverableProfile: true, expectedVersion: 1, idempotencyKey: key };
function harness() {
  let current = binding; const calls = [], steps = [], summaries = [];
  const scope = createAccountWriteScope({ sessionBinding: binding, async readSummary() { const step = summaries.shift(); if (step) return step(); return { present: Boolean(current), sessionBinding: current }; }, client: {
    async requestWithMetadata(path, options) {
      options.assertSessionBinding?.(); calls.push({ path, options }); const step = steps.shift(); if (step) await step();
      return { data: path.endsWith('/profile') ? profile : path.endsWith('/preferences') ? preferences : account, status: 200, requestId: "synthetic-server", traceId: null, clientRequestId: "synthetic-client", idempotencyKey: options.idempotencyKey ?? null, idempotencyReplayed: options.idempotencyKey ? false : null };
    },
  } });
  return { scope, calls, enqueue: step => steps.push(step), summary: step => summaries.push(step), setBinding: value => { current = value; } };
}
for (const operation of ["profile", "preferences"]) test(`account ${operation} PATCH and authoritative GET share one mounted session scope`, async () => {
  const h = harness(), result = await (operation === "profile" ? h.scope.repository.updateProfile(profileInput) : h.scope.repository.updatePreferences(preferencesInput));
  assert.equal(result.idempotencyKey, key); assert.deepEqual(h.calls.map(item => [item.path, item.options.method]), [[`/api/account/${operation}`, "PATCH"], ["/api/account", undefined]]);
  assert.ok(h.calls.every(item => item.options.auth === "required" && item.options.assertSessionBinding)); assert.equal(h.calls[0].options.signal, h.calls[1].options.signal);
});
test("closed scope rejects retained write and read callbacks before network", async () => {
  const h = harness(); h.scope.dispose();
  await assert.rejects(h.scope.repository.updateProfile(profileInput), { code: "ACCOUNT_SESSION_CHANGED" }); await assert.rejects(h.scope.repository.verify(), { code: "ACCOUNT_SESSION_CHANGED" }); assert.equal(h.calls.length, 0);
});
test("credential mismatch permanently closes the scope even when the same binding returns", async () => {
  const h = harness(); h.setBinding("synthetic-account-write-b"); await assert.rejects(h.scope.repository.updateProfile(profileInput), { code: "ACCOUNT_SESSION_CHANGED" });
  h.setBinding(binding); await assert.rejects(h.scope.repository.updateProfile(profileInput), { code: "ACCOUNT_SESSION_CHANGED" }); assert.equal(h.calls.length, 0);
});
test("unreadable secure summary fails closed before a mutation", async () => {
  const h = harness(); h.summary(() => { throw new Error("synthetic store failure"); });
  await assert.rejects(h.scope.repository.updateProfile(profileInput), { code: "ACCOUNT_SESSION_RECHECK_FAILED" }); assert.equal(h.calls.length, 0); assert.equal(h.scope.isActive(), false);
});
test("late preflight summary cannot reopen a disposed write scope", async () => {
  let release; const h = harness(); h.summary(() => new Promise(resolve => { release = resolve; })); const pending = h.scope.repository.updateProfile(profileInput);
  h.scope.dispose(); release({ present: true, sessionBinding: binding }); await assert.rejects(pending, { code: "ACCOUNT_SESSION_CHANGED" }); assert.equal(h.calls.length, 0);
});
test("account change after PATCH prevents the authoritative GET and discards the receipt", async () => {
  const h = harness(); h.enqueue(() => h.setBinding(null)); await assert.rejects(h.scope.repository.updateProfile(profileInput), { code: "ACCOUNT_SESSION_CHANGED" });
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].options.signal.aborted, true);
});
test("account change during authoritative GET cannot publish another account's response", async () => {
  const h = harness(); h.enqueue(() => {}); h.enqueue(() => h.setBinding("synthetic-account-write-b"));
  await assert.rejects(h.scope.repository.updatePreferences(preferencesInput), { code: "ACCOUNT_SESSION_CHANGED" }); assert.equal(h.calls.length, 2);
});
test("conflict reconciliation remains scoped and cannot read for a replacement identity", async () => {
  const h = harness(); h.enqueue(() => { throw new MobileApiError({ kind: "server", code: "ACCOUNT_PROFILE_VERSION_CONFLICT", status: 409, message: "synthetic" }); });
  await assert.rejects(h.scope.repository.updateProfile(profileInput), { code: "ACCOUNT_PROFILE_VERSION_CONFLICT" }); h.setBinding(null);
  await assert.rejects(h.scope.repository.verify(), { code: "ACCOUNT_SESSION_CHANGED" }); assert.equal(h.calls.length, 1);
});
test("scope preserves caller keys and inputs for explicit ambiguous retries", async () => {
  const h = harness(); h.enqueue(() => { throw new MobileApiError({ kind: "network", code: "OFFLINE", message: "synthetic" }); });
  await assert.rejects(h.scope.repository.updateProfile(profileInput), { code: "OFFLINE" }); await h.scope.repository.updateProfile(profileInput);
  assert.equal(h.calls[0].options.idempotencyKey, h.calls[1].options.idempotencyKey); assert.deepEqual(h.calls[0].options.body, h.calls[1].options.body);
});
test("send-time API fence prevents a PATCH after disposal while awaiting credentials", async () => {
  let releaseToken, sends = 0;
  const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 }, metadata: { platform: "ios", version: "synthetic" },
    sessionProvider: syntheticSessionProvider({ readAccessToken: () => new Promise(resolve => { releaseToken = resolve; }) }, () => binding), fetchImplementation: async () => { sends++; throw new Error("must not send"); } });
  const scope = createAccountWriteScope({ client, sessionBinding: binding, readSummary: async () => ({ present: true, sessionBinding: binding }) });
  const pending = scope.repository.updateProfile(profileInput); await new Promise(resolve => setImmediate(resolve)); scope.dispose(); releaseToken("synthetic-token");
  await assert.rejects(pending); assert.equal(sends, 0);
});
test("disposing a scope aborts an in-flight response and rejects its late result", async () => {
  let release; const h = harness(); h.enqueue(() => new Promise(resolve => { release = resolve; })); const pending = h.scope.repository.updateProfile(profileInput);
  await new Promise(resolve => setImmediate(resolve)); h.scope.dispose(); assert.equal(h.calls[0].options.signal.aborted, true); release();
  await assert.rejects(pending, { code: "ACCOUNT_SESSION_CHANGED" }); assert.equal(h.calls.length, 1);
});
