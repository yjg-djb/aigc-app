import assert from "node:assert/strict";
import test from "node:test";
import { createMobileSessionLifecycle } from "../src/platform/auth/mobileSessionLifecycle.ts";
import { createAccountSessionRepository } from "../src/shared/account/accountSessionRepository.ts";

test("identity operations cannot begin before mount or after unmount", () => {
  const lifetime = createMobileSessionLifecycle(); assert.equal(lifetime.begin("verify"), null); lifetime.mount(); const active = lifetime.begin("verify"); assert.ok(active);
  lifetime.unmount(); assert.equal(lifetime.current(active), false); assert.equal(lifetime.begin("sign-in"), null);
});
test("a newer read replaces and cancels the older observation", () => {
  const lifetime = createMobileSessionLifecycle(); lifetime.mount(); const boot = lifetime.begin("bootstrap"); let cancelled = 0; lifetime.own(boot, () => cancelled++);
  const verify = lifetime.begin("verify"); assert.equal(cancelled, 1); assert.equal(lifetime.current(boot), false); assert.equal(lifetime.current(verify), true);
});
for (const operation of ["sign-in", "refresh", "sign-out"]) {
  test(`${operation} supersedes a pending read and exclusively owns credential changes`, () => {
    const lifetime = createMobileSessionLifecycle(); lifetime.mount(); const read = lifetime.begin("verify"); let cancelled = false; lifetime.own(read, () => { cancelled = true; });
    const lease = lifetime.begin(operation); assert.equal(cancelled, true); assert.equal(lifetime.current(read), false);
    for (const other of ["verify", "sign-in", "refresh", "sign-out"]) assert.equal(lifetime.begin(other), null);
    assert.equal(lifetime.current(lease), true); lifetime.finish(lease); assert.ok(lifetime.begin("verify"));
  });
}
test("an old finally cannot unlock a newer sensitive identity operation", () => {
  const lifetime = createMobileSessionLifecycle(); lifetime.mount(); const read = lifetime.begin("verify"), logout = lifetime.begin("sign-out");
  assert.equal(lifetime.finish(read), false); assert.equal(lifetime.begin("sign-in"), null); assert.equal(lifetime.current(logout), true);
});
test("late cleanup registration immediately closes a stale read scope", () => {
  const lifetime = createMobileSessionLifecycle(); lifetime.mount(); const old = lifetime.begin("verify"); lifetime.begin("verify"); let cleaned = 0;
  lifetime.own(old, () => cleaned++); assert.equal(cleaned, 1);
});
test("finished operations cannot acquire fresh network resources", () => {
  const lifetime = createMobileSessionLifecycle(); lifetime.mount(); const lease = lifetime.begin("verify"); let cleaned = 0; lifetime.finish(lease);
  lifetime.own(lease, () => cleaned++); assert.equal(cleaned, 1);
});
test("unmount cancels every owned observation exactly once", () => {
  const lifetime = createMobileSessionLifecycle(); lifetime.mount(); const lease = lifetime.begin("verify"); let cleaned = 0; lifetime.own(lease, () => cleaned++); lifetime.own(lease, () => cleaned++);
  lifetime.unmount(); lifetime.unmount(); lifetime.finish(lease); assert.equal(cleaned, 2);
});
test("Strict Mode remount gets a new identity lifetime without reviving old tickets", () => {
  const lifetime = createMobileSessionLifecycle(); lifetime.mount(); const old = lifetime.begin("bootstrap"); lifetime.unmount(); lifetime.mount(); const current = lifetime.begin("bootstrap");
  assert.equal(lifetime.current(old), false); assert.equal(lifetime.current(current), true); assert.equal(lifetime.finish(old), false);
});
for (const status of [201, 202, 204]) test(`account verification rejects HTTP ${status} before decoding or publishing an identity`, async () => {
  const repository = createAccountSessionRepository({ requestWithMetadata: async () => ({ data: {}, status, requestId: "synthetic-server" }) });
  await assert.rejects(repository.verify(), { code: "ACCOUNT_READ_METADATA_INVALID" });
});
