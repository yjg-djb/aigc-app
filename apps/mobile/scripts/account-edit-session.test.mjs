import assert from "node:assert/strict";
import test from "node:test";
import { createAccountEditSession } from "../src/shared/account/accountEditSession.ts";

const binding = "synthetic-account-editor-a";
const profile = { displayName: "原昵称", bio: "原说明", avatarUrl: "", expectedVersion: 1 };
const preferences = { autoSaveCreations: true, publishPublicByDefault: false, personalizedRecommendations: false, analyticsConsent: false, discoverableProfile: true, expectedVersion: 2 };
for (const [kind, input] of [["profile", profile], ["preferences", preferences]]) {
  test(`${kind} starts only explicitly and captures its scalar content`, () => {
    const session = createAccountEditSession(binding), source = { ...input }; assert.equal(session.pendingKind(), null); assert.equal(session.canEdit(), true);
    const attempt = session.begin(kind, source); source.expectedVersion = 9;
    assert.equal(attempt.command.input.expectedVersion, input.expectedVersion); assert.equal(Object.isFrozen(attempt.command.input), true); assert.equal(Object.isFrozen(attempt.command), true); assert.equal(session.canEdit(), false); assert.equal(session.isSubmitting(), true);
    assert.equal(session.begin(kind, input), null); assert.equal(session.settle(attempt, "verified"), true); assert.equal(session.pendingKind(), null); assert.equal(session.canEdit(), true);
  });
  test(`${kind} unknown result retains the identical command through changed draft and authority`, () => {
    const session = createAccountEditSession(binding), attempt = session.begin(kind, input); session.settle(attempt, "unconfirmed");
    assert.equal(session.pendingKind(), kind); assert.equal(session.canEdit(), false); assert.equal(session.canSubmit(kind), true);
    const retried = session.begin(kind, { ...input, expectedVersion: 20, displayName: "不应提交的新输入", analyticsConsent: true });
    assert.equal(retried.command, attempt.command); assert.equal(retried.command.input, attempt.command.input); assert.equal(retried.command.input.idempotencyKey, attempt.command.input.idempotencyKey);
  });
  test(`${kind} unknown then rejected still cannot discard the original command`, () => {
    const session = createAccountEditSession(binding), first = session.begin(kind, input); session.settle(first, "unconfirmed"); const retry = session.begin(kind, input); session.settle(retry, "rejected");
    assert.equal(session.canEdit(), false); assert.equal(session.pendingKind(), kind); const verified = session.begin(kind, input); session.settle(verified, "verified"); assert.equal(session.canEdit(), true);
  });
  test(`${kind} definitive first rejection permits correction but never claims success`, () => {
    const session = createAccountEditSession(binding), attempt = session.begin(kind, input); assert.equal(session.settle(attempt, "rejected"), true); assert.equal(session.pendingKind(), null);
    const next = session.begin(kind, { ...input, expectedVersion: input.expectedVersion + 1 }); assert.notEqual(next.command.input.idempotencyKey, attempt.command.input.idempotencyKey);
  });
}
test("one pending command blocks the other account section until verified", () => {
  const session = createAccountEditSession(binding), pending = session.begin("profile", profile); session.settle(pending, "unconfirmed");
  assert.equal(session.canSubmit("preferences"), false); assert.equal(session.begin("preferences", preferences), null); assert.equal(session.pendingKind(), "profile");
  const retry = session.begin("profile", profile); session.settle(retry, "verified"); assert.ok(session.begin("preferences", preferences));
});
test("disabled editor blocks retained actions and resumes without dropping its command", () => {
  const session = createAccountEditSession(binding); session.setEnabled(false); assert.equal(session.canEdit(), false); assert.equal(session.begin("profile", profile), null);
  session.setEnabled(true); const attempt = session.begin("profile", profile); session.settle(attempt, "unconfirmed"); session.setEnabled(false);
  assert.equal(session.begin("profile", profile), null); session.setEnabled(true); assert.equal(session.begin("profile", profile).command, attempt.command);
});
test("old completion cannot settle or unlock a newer attempt", () => {
  const session = createAccountEditSession(binding), first = session.begin("profile", profile); session.settle(first, "unconfirmed"); const second = session.begin("profile", profile);
  assert.equal(session.settle(first, "verified"), false); assert.equal(session.isSubmitting(), true); assert.equal(session.begin("profile", profile), null); assert.equal(session.settle(second, "verified"), true);
});
test("disposal permanently clears pending private data and closes every retained operation", () => {
  const session = createAccountEditSession(binding), attempt = session.begin("profile", profile); session.dispose(); session.setEnabled(true);
  assert.equal(session.isActive(), false); assert.equal(session.canEdit(), false); assert.equal(session.pendingKind(), null); assert.equal(session.begin("profile", profile), null); assert.equal(session.settle(attempt, "verified"), false);
});
test("another account gets a different key for identical content and version", () => {
  const a = createAccountEditSession(binding).begin("profile", profile), b = createAccountEditSession("synthetic-account-editor-b").begin("profile", profile);
  assert.notEqual(a.command.input.idempotencyKey, b.command.input.idempotencyKey);
});
test("missing or short bindings cannot create account commands", () => {
  for (const binding of ["", "short"]) { const session = createAccountEditSession(binding); assert.equal(session.canEdit(), false); assert.equal(session.begin("profile", profile), null); }
});
