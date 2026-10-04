import { syntheticSessionProvider } from "./synthetic-session-provider.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createSessionBoundCommerceReadRepository } from "../src/shared/commerce/commerceSessionRepository.ts";
import { resolveCommerceReadSession } from "../src/shared/commerce/commerceReadSession.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";

const binding = "synthetic-commerce-account-session-one";
const id = "80000000-0000-4000-8000-000000000023";
const session = { status: "authenticated", operation: null, sessionBinding: binding, accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } } };
const methods = [["listAddresses", []], ["listCartSnapshot", []], ["listOrderPage", [{ cursor: "synthetic-cursor", limit: 20 }]], ["getOrder", [id]]];

test("commerce read boundary admits only a verified current account", () => {
  assert.deepEqual(resolveCommerceReadSession(session), { binding, state: null, verifyOnRetry: false });
  assert.equal(resolveCommerceReadSession({ ...session, account: { profile: { accountStatus: "deletion_scheduled" } } }).binding, binding);
});
for (const operation of ["sign-in", "verify", "refresh", "sign-out", "update-profile", "update-preferences"]) {
  test(`commerce reads pause during account operation ${operation}`, () => {
    const result = resolveCommerceReadSession({ ...session, operation });
    assert.equal(result.binding, null); assert.equal(result.state.status, "loading");
  });
}
for (const [change, status] of [[{ status: "booting" }, "loading"], [{ status: "signed-out" }, "authentication-required"],
  [{ status: "unverified" }, "authentication-required"], [{ status: "error" }, "error"],
  [{ accountRead: { status: "offline" } }, "offline"], [{ accountRead: { status: "loading" } }, "loading"],
  [{ accountRead: { status: "error" } }, "error"], [{ accountRead: { status: "authentication-required" } }, "error"],
  [{ sessionBinding: "short" }, "error"], [{ account: null }, "error"],
  [{ account: { profile: { accountStatus: "deleted" } } }, "error"], [{ account: { profile: { accountStatus: "deletion_executing" } } }, "error"]]) {
  test(`commerce boundary hides data for ${JSON.stringify(change)}`, () => {
    const result = resolveCommerceReadSession({ ...session, ...change });
    assert.equal(result.binding, null); assert.equal(result.state.status, status);
  });
}

test("account verification failures retry verification instead of repeatedly reading private records", () => {
  for (const status of ["offline", "error", "authentication-required"]) assert.equal(resolveCommerceReadSession({ ...session, accountRead: { status } }).verifyOnRetry, true);
  assert.equal(resolveCommerceReadSession({ ...session, status: "error" }).verifyOnRetry, false);
});

for (const [method, args] of methods) {
  test(`${method} rejects a closed session before any request`, async () => {
    let reads = 0;
    const repository = createSessionBoundCommerceReadRepository({ async request() { reads++; } }, binding, () => null);
    await assert.rejects(repository[method](...args), { code: "COMMERCE_READ_SESSION_CHANGED" });
    assert.equal(reads, 0);
  });
  test(`${method} rejects late responses and carries a send-time session fence`, async () => {
    let current = binding;
    const repository = createSessionBoundCommerceReadRepository({ async request(_path, options) {
      assert.equal(options.auth, "required"); assert.equal(options.expectedSessionBinding, binding); options.assertSessionBinding(); current = null;
      assert.throws(() => options.assertSessionBinding(), { code: "COMMERCE_READ_SESSION_CHANGED" }); return {};
    } }, binding, () => current);
    await assert.rejects(repository[method](...args), { code: "COMMERCE_READ_SESSION_CHANGED" });
  });
}

test("commerce read scope never exposes mutations or checkout authority commands", () => {
  const repository = createSessionBoundCommerceReadRepository({}, binding, () => binding);
  assert.deepEqual(Object.keys(repository).sort(), ["getOrder", "listAddresses", "listCartSnapshot", "listOrderPage"]);
});

for (const switchAt of ["access-token", "response", "recovery"]) {
  test(`actual HTTP commerce fence prevents new-account requests during ${switchAt}`, async () => {
    let current = binding, sends = 0, recoveries = 0;
    const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 }, metadata: { platform: "ios", version: "synthetic" },
      sessionProvider: syntheticSessionProvider({ async readAccessToken() { if (switchAt === "access-token") current = null; return "synthetic-token"; }, async recoverAccessToken() { recoveries++; current = null; return "synthetic-other-token"; } }, () => binding),
      async fetchImplementation() { sends++; if (switchAt === "response") current = null; return new Response("{}", { status: 401 }); },
    });
    const repository = createSessionBoundCommerceReadRepository(client, binding, () => current);
    await assert.rejects(repository.listAddresses(), { code: "COMMERCE_READ_SESSION_CHANGED" });
    assert.equal(sends, switchAt === "access-token" ? 0 : 1); assert.equal(recoveries, switchAt === "recovery" ? 1 : 0);
  });
}
