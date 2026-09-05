import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { canEditAccount, accountEditingRestriction, assertAccountEditable } from "../src/shared/account/accountEditingPolicy.ts";

for (const status of ["active", "deletion_scheduled"]) test(`${status} preserves the existing server permission to edit profile and preferences`, () => {
  assert.equal(canEditAccount(status), true); assert.equal(accountEditingRestriction(status), null); assert.doesNotThrow(() => assertAccountEditable(status));
});
for (const status of ["deletion_executing", "deleted"]) test(`${status} closes account editing without treating the current credential as invalid`, () => {
  assert.equal(canEditAccount(status), false); assert.ok(accountEditingRestriction(status));
  assert.throws(() => assertAccountEditable(status), error => error.code === "ACCOUNT_WRITE_UNAVAILABLE" && error.kind === "server" && !error.retryable);
});
test("missing or unknown lifecycle values never grant editing permission", () => {
  for (const status of [undefined, null, "", "unknown", "ACTIVE", {}, 1]) { assert.equal(canEditAccount(status), false); assert.throws(() => assertAccountEditable(status), { code: "ACCOUNT_WRITE_UNAVAILABLE" }); }
});
test("lifecycle restrictions describe separate executing and completed states", () => {
  assert.match(accountEditingRestriction("deletion_executing"), /正在注销/); assert.match(accountEditingRestriction("deleted"), /已注销/);
  assert.doesNotMatch(accountEditingRestriction("deletion_executing"), /已注销/);
});
test("Provider and editor enforce lifecycle eligibility independently of disabled props", async () => {
  const [provider, controller, sections] = await Promise.all([readFile(new URL("../src/platform/auth/MobileSessionProvider.tsx", import.meta.url), "utf8"), readFile(new URL("../src/features/account/useAccountWriteController.ts", import.meta.url), "utf8"), readFile(new URL("../src/features/account/AccountWriteSections.tsx", import.meta.url), "utf8")]);
  assert.match(provider, /canEditAccount\(state\.account\?\.profile\.accountStatus\)/); assert.equal((provider.match(/assertAccountEditable\(state\.account\.profile\.accountStatus\)/g) ?? []).length, 2);
  assert.match(controller, /\[input\.sessionBinding, editingAllowed\]/); assert.match(controller, /const disabled = input\.disabled \|\| !editingAllowed/); assert.match(controller, /stateEditingAllowed !== editingAllowed/);
  assert.match(sections, /accountEditingRestriction\(props\.account\.profile\.accountStatus\)/);
});
