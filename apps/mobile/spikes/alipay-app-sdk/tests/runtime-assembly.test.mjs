import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { resolveSpikeConfiguration } from '../configuration.cjs';
import { createAlipayActionRepository } from '../../../src/shared/payments/alipayActionRepository.ts';
import { createAlipayPaymentCandidateRoutes } from '../../../../../server/api/routes/alipay-payment-candidate-routes.ts';
import { createAlipayAppOrderSigner } from '../../../../../server/integrations/alipay-app-order.ts';
import { alipayInput, alipayOptions, alipayNow } from '../../../../../tests/fixtures/alipay-app.ts';

// Native registration is substituted only in this test process; all composition and route code is real.
const hook = registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'expo' && context.parentURL?.endsWith('/payments/nativeBridge.ts')) return {
    shortCircuit: true, url: 'data:text/javascript,export const requireOptionalNativeModule = () => ({ pay() { throw new Error("Unexpected native payment"); } });',
  };
  return next(specifier, context);
} });
let createSpikePaymentRuntime;
try { ({ createSpikePaymentRuntime } = await import('../src/platform/payments/spikePaymentRuntime.ts')); } finally { hook.deregister(); }

test('assembled Alipay runtime reaches the single-provider authenticated action route without WeChat configuration or native dispatch', async () => {
  const input = alipayInput(), merchant = { ...alipayOptions(), notifyUrl: 'https://api.example.test/mobile-candidate/app-api/api/payments/provider-events/alipay' };
  const prepared = createAlipayAppOrderSigner(merchant).prepareIntent(input, 'Synthetic physical goods');
  const scope = resolveSpikeConfiguration({ environment: 'development', apiBaseUrl: 'https://api.example.test/mobile-candidate/app-api', oidcIssuer: 'https://auth.example.test/realms/payment',
    oidcRegistrationVerified: true, alipay: { appId: merchant.appId, sellerId: merchant.sellerId, notifyUrl: merchant.notifyUrl, testPaymentAuthorized: true } });
  const binding = 'synthetic-assembled-alipay-session';
  const action = { version: 1, type: 'alipay_app', localPaymentId: input.localPaymentId, orderId: input.orderId, idempotencyKey: input.idempotencyKey,
    providerPaymentId: prepared.reference.providerPaymentId, issuedAt: prepared.signedAt, expiresAt: prepared.effectiveExpiresAt, parameters: { orderString: prepared.orderString } };
  const reads = []; let authenticated = 0;
  const handler = createAlipayPaymentCandidateRoutes({ authenticate: async () => { authenticated++; return { accountId: 'synthetic-account' }; },
    send: (res, status, payload) => { assert.equal(status, 200); res.payload = payload; },
    candidate: { service: {}, actions: { async read(principal, orderId, key) { assert.equal(principal.accountId, 'synthetic-account');
      assert.equal(orderId, input.orderId); assert.equal(key, input.idempotencyKey); return { status: 'ready', action }; } } } });
  const client = { async requestWithMetadata() { throw new Error('Unexpected payment intent creation'); }, async request(path, options) {
    assert.equal(options.expectedSessionBinding, binding); assert.equal(options.auth, 'required');
    reads.push(path); const res = { setHeader() {} };
    assert.equal(await handler({ req: { method: 'GET' }, res, url: new URL(path, 'https://api.example.test') }), true);
    return res.payload;
  } };
  let consent = false;
  const runtime = createSpikePaymentRuntime(scope, client, binding, () => binding, () => consent);
  assert.equal(runtime.adapter.availability('alipay').status, 'unavailable'); consent = true;
  assert.equal(runtime.adapter.availability('alipay').status, 'available'); assert.equal(runtime.wechatpay, undefined);
  const original = { attempt: { id: input.localPaymentId, orderId: input.orderId, provider: 'alipay', amountMinor: input.amountMinor, currency: 'CNY', status: 'pending',
    providerPaymentId: prepared.reference.providerPaymentId, providerExpiresAt: prepared.effectiveExpiresAt, updatedAt: prepared.signedAt },
    authority: { order: { id: input.orderId, totalMinor: input.amountMinor, currency: 'CNY', status: 'pending_payment', paymentStatus: 'unpaid', paymentAnomaly: null,
      paymentDueAt: input.expiresAt }, gateway: { configured: true, providers: ['alipay'] } } };
  const repository = createAlipayActionRepository(client, { recoverIntent: async () => original }, { ...runtime.alipay,
    sessionBinding: binding, currentSessionBinding: () => binding, now: () => alipayNow });
  const result = await repository.read({ orderId: input.orderId, provider: 'alipay', idempotencyKey: input.idempotencyKey });
  assert.equal(result.status, 'ready'); assert.equal(authenticated, 1); assert.ok(reads[0].endsWith('/alipay-app-action'));
});
