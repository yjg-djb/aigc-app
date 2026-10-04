import { syntheticSessionProvider } from "./synthetic-session-provider.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createSessionBoundCommerceMutationRepository } from "../src/shared/commerce/commerceSessionRepository.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";

const binding = "synthetic-commerce-mutation-session";
const id = "80000000-0000-4000-8000-000000000023", key = "80000000-0000-4000-8000-000000000024", time = "2026-09-06T00:00:00.000Z";
const address = { recipient: "synthetic", phone: "00000000000", province: "", city: "", district: "", detail: "synthetic-only", isDefault: false };
const methods = [["createAddress", [address, key]], ["updateAddress", [id, address, time, key]], ["deleteAddress", [id, time, key]],
  ["addCartItem", [{ productId: id, variantId: null, quantity: 1, customization: {}, expectedUpdatedAt: null }, key]],
  ["updateCartItem", [id, { quantity: 2, customization: {} }, time, key]], ["removeCartItem", [id, time, key]]];

for (const [method, args] of methods) {
  test(`${method} cannot send after its originating account scope closes`, async () => {
    let sends = 0;
    const repository = createSessionBoundCommerceMutationRepository({ async requestWithMetadata() { sends++; } }, binding, () => null);
    await assert.rejects(repository[method](...args), { code: "COMMERCE_MUTATION_SESSION_CHANGED" }); assert.equal(sends, 0);
  });
  test(`${method} checks the session again before accepting a response`, async () => {
    let current = binding, sends = 0;
    const repository = createSessionBoundCommerceMutationRepository({ async requestWithMetadata(_path, options) {
      sends++; assert.equal(options.auth, "required"); assert.equal(options.expectedSessionBinding, binding); assert.equal(options.idempotencyKey, key); options.assertSessionBinding();
      current = null; assert.throws(() => options.assertSessionBinding(), { code: "COMMERCE_MUTATION_SESSION_CHANGED" }); return {};
    } }, binding, () => current);
    await assert.rejects(repository[method](...args), { code: "COMMERCE_MUTATION_SESSION_CHANGED" }); assert.equal(sends, 1);
  });
}

for (const switchAt of ["access-token", "response", "recovery"]) {
  test(`actual HTTP mutation does not use another account during ${switchAt}`, async () => {
    let current = binding, sends = 0, recoveries = 0;
    const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 }, metadata: { platform: "ios", version: "synthetic" },
      sessionProvider: syntheticSessionProvider({ async readAccessToken() { if (switchAt === "access-token") current = null; return "synthetic-token"; }, async recoverAccessToken() { recoveries++; current = null; return "synthetic-other-token"; } }, () => binding),
      async fetchImplementation() { sends++; if (switchAt === "response") current = null; return new Response("{}", { status: 401 }); },
    });
    const repository = createSessionBoundCommerceMutationRepository(client, binding, () => current);
    await assert.rejects(repository.createAddress(address, key), { code: "COMMERCE_MUTATION_SESSION_CHANGED" });
    assert.equal(sends, switchAt === "access-token" ? 0 : 1); assert.equal(recoveries, switchAt === "recovery" ? 1 : 0);
  });
}

test("address and cart mutation capability cannot access checkout, orders or payment", () => {
  const repository = createSessionBoundCommerceMutationRepository({}, binding, () => binding);
  assert.deepEqual(Object.keys(repository).sort(), ["addCartItem", "createAddress", "deleteAddress", "listAddresses", "listCartSnapshot", "removeCartItem", "updateAddress", "updateCartItem"]);
});

test("mutation authority reread is also rejected when the originating scope closes", async () => {
  let reads = 0;
  const repository = createSessionBoundCommerceMutationRepository({ async request() { reads++; } }, binding, () => null);
  await assert.rejects(repository.listAddresses(), { code: "COMMERCE_MUTATION_SESSION_CHANGED" });
  await assert.rejects(repository.listCartSnapshot(), { code: "COMMERCE_MUTATION_SESSION_CHANGED" });
  assert.equal(reads, 0);
});
