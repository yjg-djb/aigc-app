import { accountRightsActions } from "../src/shared/messages/accountRightsActions.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { decodeAccountRights } from "../src/shared/account/accountRights.ts";
import { createAccountSessionRepository } from "../src/shared/account/accountSessionRepository.ts";
import { zhCN } from "../src/shared/messages/zh-CN.ts";

const id = "f0000000-0000-4000-8000-000000000001", date = "2026-09-06T00:00:00.000Z";
const exported = (status = "pending") => ({ id, status, format: "json", requested_at: date, completed_at: null, expires_at: null, size_bytes: null, error_code: null });
const deletion = (status = "scheduled") => ({ id, status, version: 1, requested_at: date, scheduled_for: "2026-09-13T00:00:00.000Z", cancelled_at: null });

for (const status of ["pending", "processing", "ready", "failed", "cancelled", "expired"]) test(`export ${status} remains an explicit authoritative status with its own readable label`, () => {
  const value = decodeAccountRights([exported(status)], null); assert.equal(value.exports[0].status, status); assert.ok(zhCN.accountRights.exportStatus[status]);
  assert.equal(value.exports[0].completedAt, null); assert.equal(value.exports[0].sizeBytes, null);
});
for (const status of ["scheduled", "executing", "cancelled", "completed", "failed"]) test(`deletion ${status} is preserved instead of reduced to an active-request boolean`, () => {
  const value = decodeAccountRights([], deletion(status)); assert.equal(value.deletion.status, status); assert.ok(zhCN.accountRights.deletionStatus[status]);
});

test("no records are represented as empty data, not a fabricated task", () => {
  assert.deepEqual(decodeAccountRights([], null), { exports: [], deletion: null });
});

test("rights decoder returns frozen metadata snapshots and drops payloads, URLs and raw error details", () => {
  const source = { ...exported("ready"), export_payload: { private: true }, download_url: "https://private.invalid", error_code: "SYNTHETIC_DETAIL", completed_at: date, expires_at: "2026-09-07T00:00:00.000Z", size_bytes: 0 }, request = deletion();
  const decoded = decodeAccountRights([source], request); source.status = "failed"; request.status = "cancelled";
  assert.equal(decoded.exports[0].status, "ready"); assert.equal(decoded.deletion.status, "scheduled"); assert.equal(decoded.exports[0].sizeBytes, 0);
  assert.equal(Object.isFrozen(decoded.exports), true); assert.equal(Object.isFrozen(decoded.exports[0]), true); assert.equal(Object.isFrozen(decoded.deletion), true);
  assert.deepEqual(Object.keys(decoded.exports[0]).sort(), ["completedAt", "expiresAt", "format", "id", "requestedAt", "sizeBytes", "status"].sort());
});

test("account rights are bounded to the server endpoint's five-record window", () => {
  const records = Array.from({ length: 5 }, (_, index) => ({ ...exported(), id: `f0000000-0000-4000-8000-${String(index).padStart(12, "0")}` }));
  assert.equal(decodeAccountRights(records, null).exports.length, 5); assert.throws(() => decodeAccountRights([...records, { ...exported(), id: "f0000000-0000-4000-8000-000000000099" }], null), { code: "ACCOUNT_RESPONSE_INVALID" });
});

test("duplicate export identifiers, including case variants, are rejected", () => {
  assert.throws(() => decodeAccountRights([exported(), { ...exported(), id: id.toUpperCase() }], null), { code: "ACCOUNT_RESPONSE_INVALID" });
});

test("malformed rights records never pass as displayable account authority", () => {
  for (const field of [{ id: "" }, { status: "downloaded" }, { format: "csv" }, { requested_at: "2026-02-30T00:00:00Z" }, { completed_at: "tomorrow" }, { expires_at: undefined }, { size_bytes: -1 }, { size_bytes: Number.MAX_SAFE_INTEGER + 1 }, { error_code: {} }]) {
    assert.throws(() => decodeAccountRights([{ ...exported(), ...field }], null), { code: "ACCOUNT_RESPONSE_INVALID" });
  }
  for (const field of [{ id: "not-an-id" }, { status: "approved" }, { version: 0 }, { version: Number.MAX_SAFE_INTEGER + 1 }, { scheduled_for: "yesterday" }, { cancelled_at: undefined }]) {
    assert.throws(() => decodeAccountRights([], { ...deletion(), ...field }), { code: "ACCOUNT_RESPONSE_INVALID" });
  }
});

test("known timestamps cannot reverse request, generation, expiry or cancellation order", () => {
  const earlier = "2026-09-05T00:00:00.000Z";
  for (const item of [{ ...exported(), completed_at: earlier }, { ...exported(), expires_at: earlier }, { ...exported(), completed_at: "2026-09-07T00:00:00Z", expires_at: date }]) assert.throws(() => decodeAccountRights([item], null), { code: "ACCOUNT_RESPONSE_INVALID" });
  for (const item of [{ ...deletion(), scheduled_for: earlier }, { ...deletion(), cancelled_at: earlier }]) assert.throws(() => decodeAccountRights([], item), { code: "ACCOUNT_RESPONSE_INVALID" });
});

test("UTC timestamps preserve supplied fractional precision without inventing missing values", () => {
  const value = "2026-09-06T00:00:00.123456Z", decoded = decodeAccountRights([{ ...exported(), requested_at: value }], null);
  assert.equal(decoded.exports[0].requestedAt, value); assert.equal(decoded.exports[0].expiresAt, null);
});

test("account GET exposes decoded recent rights without additional requests", async () => {
  const requests = [], record = { profile: { display_name: "合成账号", bio: null, avatar_url: null, version: 1, account_status: "active", updated_at: null }, preferences: { auto_save_creations: false, publish_public_by_default: false, personalized_recommendations: false, analytics_consent: false, discoverable_profile: false, version: 1, updated_at: null }, exports: [exported("failed")], deletion: deletion("cancelled") };
  const repository = createAccountSessionRepository({ requestWithMetadata: async (path, options) => { requests.push({ path, options }); return { status: 200, requestId: "synthetic-server", traceId: null, data: record }; } });
  const result = await repository.verify(); assert.equal(requests.length, 1); assert.equal(requests[0].path, "/api/account"); assert.equal(requests[0].options.auth, "required"); assert.equal(result.account.exports[0].status, "failed"); assert.equal(result.account.deletion.status, "cancelled"); assert.equal(result.account.exportCount, 1); assert.equal(result.account.hasDeletionRequest, true);
});

test("rights UI delegates commands and rereads without presenting local sensitive-command success", async () => {
  const [screen, rights] = await Promise.all([readFile(new URL("../src/features/account/AccountCenterScreen.tsx", import.meta.url), "utf8"), readFile(new URL("../src/features/account/AccountRightsActions.tsx", import.meta.url), "utf8")]);
  assert.match(screen, /onRefresh=\{\(\) => void session\.verify\(\)\}/); assert.doesNotMatch(screen, /exportState|deletePhrase|scheduleTimeout|TextInput|已接真实 Staging/);
  assert.doesNotMatch(rights, /fetch\s*\(|requestWithMetadata|download_url|export_payload|numberOfLines|allowFontScaling=\{false\}/);
  assert.match(rights, /disabled=\{disabled\} onPress=\{disabled \? undefined : onPress\}/);
  assert.match(rights, /props\.account\.deletionRequestAvailable === true/);
  assert.match(accountRightsActions.unavailable, /暂不可用/); assert.match(accountRightsActions.scheduledBody("x"), /可以随时撤销/);
});
