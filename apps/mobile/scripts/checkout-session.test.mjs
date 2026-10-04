import assert from "node:assert/strict";
import test from "node:test";
import { createSessionBoundCommerceCheckoutRepository } from "../src/shared/commerce/commerceSessionRepository.ts";

const binding = "synthetic-checkout-session-one", id = "80000000-0000-4000-8000-000000000023", key = "80000000-0000-4000-8000-000000000024";
const input = { addressId: id, expectedCartVersion: key, items: [{ productId: id, variantId: null, quantity: 1, expectedPriceVersion: key, customization: {} }] };
const methods = [["listAddresses", []], ["listCartSnapshot", []], ["preflightWithMetadata", [input]], ["getCurrentOrderSubmissionIntent", [id]],
  ["prepareOrderSubmissionIntent", [input, id, key]], ["commitOrderSubmissionIntent", [key, id]], ["consumeOrderSubmissionIntent", [key, id]], ["getOrder", [id]]];
const intent = { idempotency_key: key, session_binding_id: id, status: "prepared", order_id: null, failure_code: null,
  expires_at: "2026-09-07T00:00:00.000Z", created_at: "2026-09-06T00:00:00.000Z", updated_at: "2026-09-06T00:00:00.000Z" };

for (const [method, args] of methods) {
  test(`checkout ${method} rejects a closed scope before sending`, async () => {
    let sends = 0;
    const repository = createSessionBoundCommerceCheckoutRepository({ async request() { sends++; }, async requestWithMetadata() { sends++; } }, binding, () => null);
    await assert.rejects(repository[method](...args), { code: "COMMERCE_MUTATION_SESSION_CHANGED" }); assert.equal(sends, 0);
  });
  test(`checkout ${method} fences token/send callbacks and delayed responses`, async () => {
    let current = binding, sends = 0;
    async function request(_path, options) { sends++; assert.equal(options.auth, "required"); assert.equal(options.expectedSessionBinding, binding); options.assertSessionBinding(); current = null;
      assert.throws(() => options.assertSessionBinding(), { code: "COMMERCE_MUTATION_SESSION_CHANGED" }); return {}; }
    const repository = createSessionBoundCommerceCheckoutRepository({ request, requestWithMetadata: request }, binding, () => current);
    await assert.rejects(repository[method](...args), { code: "COMMERCE_MUTATION_SESSION_CHANGED" }); assert.equal(sends, 1);
  });
}

for (const change of [{ session_binding_id: key }, { idempotency_key: "not-a-key" }, { status: "consumed" }]) {
  test(`recovery refuses an unusable or differently bound intent: ${JSON.stringify(change)}`, async () => {
    let writes = 0;
    const repository = createSessionBoundCommerceCheckoutRepository({ async request() { return { intent: { ...intent, ...change } }; }, async requestWithMetadata() { writes++; } }, binding, () => binding);
    await assert.rejects(repository.getCurrentOrderSubmissionIntent(id), { code: "CHECKOUT_RECOVERY_INTENT_BINDING_INVALID" }); assert.equal(writes, 0);
  });
}

test("recovery accepts an exact bound reference, including normalized query input", async () => {
  const reads = [];
  const repository = createSessionBoundCommerceCheckoutRepository({ async request(path) { reads.push(path); return { intent }; } }, binding, () => binding);
  const result = await repository.getCurrentOrderSubmissionIntent(` ${id.toUpperCase()} `);
  assert.equal(result.sessionBindingId, id); assert.equal(result.idempotencyKey, key);
  assert.equal(reads[0], `/api/orders/submission-intents/current?session_binding_id=${id}`);
});

test("missing durable intent remains null and cannot imply permission to commit", async () => {
  const repository = createSessionBoundCommerceCheckoutRepository({ async request() { return { intent: null }; } }, binding, () => binding);
  assert.equal(await repository.getCurrentOrderSubmissionIntent(id), null);
});

test("checkout scope excludes direct order creation, address/cart mutations and payment", () => {
  const repository = createSessionBoundCommerceCheckoutRepository({}, binding, () => binding);
  assert.deepEqual(Object.keys(repository).sort(), ["commitOrderSubmissionIntent", "consumeOrderSubmissionIntent", "getCurrentOrderSubmissionIntent", "getOrder", "listAddresses", "listCartSnapshot", "preflightWithMetadata", "prepareOrderSubmissionIntent"]);
});
