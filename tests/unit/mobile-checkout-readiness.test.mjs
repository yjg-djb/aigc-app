import assert from "node:assert/strict";
import test from "node:test";
import { assessCheckoutDeployment } from "../../scripts/check-mobile-checkout-readiness.mjs";
const checkout = { contract: "commerce-checkout-v2", direct: true, cart: true, submissionIntents: true };
const response = () => ({ status: 200, body: { ok: true, status: "ready", releaseSha: "a".repeat(40), checkout: { ...checkout } } });
test("legacy healthy API and ready Alipay worker do not establish direct checkout support", () => {
  const old = response(); delete old.body.checkout; old.body.alipay = { configured: true, workerReady: true };
  assert.deepEqual(assessCheckoutDeployment(old, old).blockers, ["CHECKOUT_DIRECT_CONTRACT_UNAVAILABLE"]);
});
test("health and readiness must both report the same direct/cart/recovery contract", () => {
  for (const side of [0, 1]) for (const change of [null, {}, { ...checkout, direct: false }, { ...checkout, cart: false }, { ...checkout, submissionIntents: false }, { ...checkout, contract: "other" }]) {
    const pair = [response(), response()]; pair[side].body.checkout = change;
    assert.equal(assessCheckoutDeployment(...pair).status, "blocked");
  }
});
test("mismatched release, failing dependency and failed HTTP block acceptance", () => {
  for (const change of [{ status: 503 }, { body: { ...response().body, ok: false } }, { body: { ...response().body, status: "starting" } }, { body: { ...response().body, releaseSha: "b".repeat(40) } }]) {
    assert.equal(assessCheckoutDeployment(response(), { ...response(), ...change }).status, "blocked");
  }
});
test("matching current service permits the build gate but never claims real payment acceptance", () => {
  const result = assessCheckoutDeployment(response(), response()); assert.equal(result.status, "passed");
  assert.equal(result.authenticatedCheckoutVerified, false); assert.equal(result.paymentVerified, false);
});
