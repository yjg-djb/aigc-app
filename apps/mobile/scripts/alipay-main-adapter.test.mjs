import assert from 'node:assert/strict';
import test from 'node:test';
import { createAlipayCandidateAdapter } from '../src/platform/payments/createAlipayCandidateAdapter.ts';
import { createAlipayAppOrderSigner } from '../../../server/integrations/alipay-app-order.ts';
import { alipayInput, alipayOptions, alipayNow } from '../../../tests/fixtures/alipay-app.ts';

const session = 'synthetic-alipay-spike-session';
function fixture(bridgeResult = { status: 'returned', providerCode: '9000' }) {
  const request = alipayInput();
  const prepared = createAlipayAppOrderSigner(alipayOptions()).prepareIntent(request, 'Synthetic physical goods');
  const action = { version: 1, type: 'alipay_app', localPaymentId: request.localPaymentId, orderId: request.orderId,
    idempotencyKey: request.idempotencyKey, providerPaymentId: prepared.reference.providerPaymentId, issuedAt: prepared.signedAt,
    expiresAt: prepared.effectiveExpiresAt, parameters: { orderString: prepared.orderString } };
  const input = { productKind: 'physical-order', provider: 'alipay', orderId: request.orderId, attemptId: request.localPaymentId, action };
  const calls = [];
  let binding = session, consent = true;
  const options = { module: { async pay(...args) { calls.push(args); return typeof bridgeResult === 'function' ? bridgeResult() : bridgeResult; } },
    candidateAllowed: () => true, sessionBinding: session, currentSessionBinding: () => binding, privacyAccepted: () => consent, now: () => alipayNow };
  return { input, calls, options, adapter: createAlipayCandidateAdapter(options), switchSession: () => { binding = 'synthetic-other-account'; },
    revokeConsent: () => { consent = false; } };
}

test('SDK 9000 remains a return observation, with original signed bytes and no money authority', async () => {
  const h = fixture();
  assert.deepEqual(h.adapter.availability('alipay'), { status: 'available' });
  assert.deepEqual(await h.adapter.launchAlipay(h.input), { status: 'returned' });
  assert.deepEqual(h.calls, [[h.input.action.parameters.orderString, Date.parse(h.input.action.expiresAt), true]]);
  assert.equal(h.adapter.availability('wechatpay').status, 'unavailable');
  assert.equal((await h.adapter.launch(h.input)).status, 'unavailable');
  assert.equal(h.calls.length, 1);
});

for (const [code, status] of [['6001', 'cancelled'], ['6002', 'unknown'], ['6004', 'unknown'], ['8000', 'unknown'], ['unknown', 'unknown'], ['4000', 'returned']]) {
  test(`native ${code} is only ${status}`, async () => {
    const h = fixture({ status, providerCode: code });
    assert.deepEqual(await h.adapter.launchAlipay(h.input), { status });
  });
}

test('unavailable module, missing consent and changed account prevent native calls', async () => {
  const h = fixture();
  const missing = createAlipayCandidateAdapter({ ...h.options, module: null });
  assert.equal(missing.availability('alipay').status, 'unavailable');
  assert.equal((await missing.launchAlipay(h.input)).status, 'unavailable');
  h.revokeConsent();
  assert.equal(h.adapter.availability('alipay').status, 'unavailable');
  await assert.rejects(h.adapter.launchAlipay(h.input), { code: 'ALIPAY_PRIVACY_REQUIRED' });
  h.switchSession();
  await assert.rejects(h.adapter.launchAlipay(h.input), { code: 'PAYMENT_SESSION_CHANGED' });
  assert.equal(h.calls.length, 0);
});

for (const [label, mutate] of [
  ['other order', value => { value.orderId = alipayInput().idempotencyKey; }],
  ['other attempt', value => { value.attemptId = alipayInput().idempotencyKey; }],
  ['digital entitlement', value => { value.productKind = 'digital-credits'; }],
  ['expired action', value => { value.action.expiresAt = new Date(alipayNow + 4999).toISOString(); }],
  ['invalid timestamp', value => { value.action.issuedAt = 'not-a-date'; }],
  ['non-canonical timestamp', value => { value.action.issuedAt = value.action.issuedAt.replace('Z', '+00:00'); }],
  ['oversized parameters', value => { value.action.parameters.orderString = 'x'.repeat(8193); }],
  ['control character', value => { value.action.parameters.orderString += '\n'; }],
]) test(`${label} is rejected before handoff`, async () => {
  const h = fixture(); mutate(h.input);
  await assert.rejects(h.adapter.launchAlipay(h.input), { code: 'ALIPAY_ACTION_INVALID' });
  assert.equal(h.calls.length, 0);
});

test('pending native promise prevents overlapping launch; late return after account switch is discarded', async () => {
  let complete;
  const h = fixture(() => new Promise(resolve => { complete = resolve; }));
  const pending = h.adapter.launchAlipay(h.input);
  await assert.rejects(h.adapter.launchAlipay(h.input), { code: 'ALIPAY_NATIVE_BUSY' });
  h.switchSession(); complete({ status: 'returned', providerCode: '9000' });
  await assert.rejects(pending, { code: 'PAYMENT_SESSION_CHANGED' });
  assert.equal(h.calls.length, 1);
});

test('native error is sanitized, preserves known codes and releases settled invocation', async () => {
  let reject = true;
  const h = fixture(() => { if (reject) throw Object.assign(new Error('SECRET signed order'), { code: 'ALIPAY_NATIVE_BUSY', details: 'SECRET' });
    return { status: 'unknown', providerCode: '6002' }; });
  await assert.rejects(h.adapter.launchAlipay(h.input), error => {
    assert.equal(error.code, 'ALIPAY_NATIVE_BUSY'); assert.equal(error.cause, undefined);
    assert.equal(error.details, undefined); assert.doesNotMatch(error.message, /SECRET/); return true;
  });
  reject = false;
  assert.deepEqual(await h.adapter.launchAlipay(h.input), { status: 'unknown' });
});

for (const value of [null, { status: 'paid', providerCode: '9000' }, { status: 'returned', providerCode: '6001' },
  { status: 'returned', providerCode: '9000', result: 'signed secret' }, { status: 'unknown', providerCode: 'bad' }]) {
  test('malformed or excessive native output is not exposed', async () => {
    const h = fixture(value);
    await assert.rejects(h.adapter.launchAlipay(h.input), { code: 'ALIPAY_NATIVE_RESPONSE_INVALID' });
  });
}
