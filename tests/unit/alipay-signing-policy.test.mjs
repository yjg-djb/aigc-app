import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { createAlipayAppOrderSigner, createAlipayAppOrderPreparer } from '../../server/integrations/alipay-app-order.ts';
import { captureAlipaySigning, localAlipaySigning } from '../../server/integrations/alipay-signing.ts';
import { captureSigningPolicy, validateAlipaySigningFields } from '../../server/integrations/alipay-signing-policy.ts';

const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = key.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const now = Date.now();
const merchant = { appId: '2021000000000001', sellerId: '2088000000000001', keyMode: 'public_key', notifyUrl: 'https://example.test/notify' };
const request = { provider: 'alipay', localPaymentId: '12345678-1234-4234-8234-123456789abc', orderId: '22345678-1234-4234-8234-123456789abc', idempotencyKey: '32345678-1234-4234-8234-123456789abc',
  orderNo: 'SYNTHETIC', amountMinor: 1234, currency: 'CNY', expiresAt: new Date(now + 600000).toISOString() };
const policy = captureSigningPolicy({ appId: merchant.appId, sellerId: merchant.sellerId, notifyUrl: merchant.notifyUrl, maxAmountMinor: 200000, allowRefunds: false });
const local = localAlipaySigning(pem);
const command = createAlipayAppOrderSigner({ ...merchant, appPrivateKeyPem: pem, now: () => now }).prepareIntent(request, 'Synthetic');
const fields = Object.fromEntries([...new URLSearchParams(command.orderString)].filter(([name]) => name !== 'sign'));

test('limited refund permission matches one original payment and exact amount', () => {
  const outTradeNo = request.localPaymentId.replaceAll('-', '');
  const exception = captureSigningPolicy({...policy, singleRefund:{outTradeNo, amountMinor:10}});
  const {notify_url, ...base} = fields;
  const refund = (trade, amount) => ({...base, format:'JSON', method:'alipay.trade.refund',
    biz_content:JSON.stringify({out_trade_no:trade, out_request_no:'b'.repeat(32), refund_amount:amount})});
  assert.equal(validateAlipaySigningFields(refund(outTradeNo,'0.10'),exception,now).method,'alipay.trade.refund');
  for (const input of [refund('c'.repeat(32),'0.10'),refund(outTradeNo,'0.01'),refund(outTradeNo,'0.11')])
    assert.throws(()=>validateAlipaySigningFields(input,exception,now));
  assert.throws(()=>validateAlipaySigningFields(refund(outTradeNo,'0.10'),policy,now));
  assert.throws(()=>captureSigningPolicy({...exception,allowRefunds:true}));
});

test('isolated async signing produces the exact existing RSA2 cashier command', async () => {
  const signingProvider = { publicKeyPem: local.publicKeyPem, sign: async value => local.sign(validateAlipaySigningFields(value, policy, now)) };
  const remote = await createAlipayAppOrderPreparer({ ...merchant, signingProvider, now: () => now }).prepareIntent(request, 'Synthetic');
  assert.deepEqual(remote, command);
});
test('signer refuses a different merchant, callback, algorithm, arbitrary method and hidden fields', () => {
  for (const change of [{ app_id: '2021000000000002' }, { notify_url: 'https://evil.test/notify' }, { sign_type: 'RSA' }, { method: 'alipay.fund.trans.uni.transfer' },
    { sign: 'ignored' }, { app_auth_token: 'forbidden' }, { format: 'JSON' }, { timestamp: '2000-01-01 00:00:00' }]) {
    assert.throws(() => validateAlipaySigningFields({ ...fields, ...change }, policy, now));
  }
});
test('signer refuses amount expansion, altered seller, extra trade identifiers and duplicate JSON fields', () => {
  const biz = JSON.parse(fields.biz_content);
  for (const change of [{ total_amount: '2000.01' }, { total_amount: '0.00' }, { total_amount: '01.00' }, { total_amount: '1e3' }, { seller_id: '2088000000000002' },
    { product_code: 'TRANSFER' }, { trade_no: '1234567812345678' }, { time_expire: '2099-01-01 00:00' }, { subject: 'bad\nsubject' }]) {
    assert.throws(() => validateAlipaySigningFields({ ...fields, biz_content: JSON.stringify({ ...biz, ...change }) }, policy, now));
  }
  assert.throws(() => validateAlipaySigningFields({ ...fields, biz_content: fields.biz_content.replace('{', '{"total_amount":"9999.00",') }, policy, now));
});
test('refund execution needs explicit signer policy; read-only queries remain constrained', () => {
  const other = { ...fields }; delete other.notify_url;
  const query = { ...other, format: 'JSON', method: 'alipay.trade.query', biz_content: JSON.stringify({ out_trade_no: request.localPaymentId.replaceAll('-', '') }) };
  assert.deepEqual(validateAlipaySigningFields(query, policy, now), query);
  const refund = { ...query, method: 'alipay.trade.refund', biz_content: JSON.stringify({ out_trade_no: request.localPaymentId.replaceAll('-', ''), out_request_no: request.idempotencyKey.replaceAll('-', ''), refund_amount: '12.34' }) };
  assert.throws(() => validateAlipaySigningFields(refund, policy, now));
  assert.deepEqual(validateAlipaySigningFields(refund, { ...policy, allowRefunds: true }, now), refund);
});
test('API verifies signer output against pinned public key and rejects mixed local/remote credentials', async () => {
  const other = localAlipaySigning(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
  await assert.rejects(captureAlipaySigning({ signingProvider: { publicKeyPem: local.publicKeyPem, sign: async value => other.sign(value) } }).sign(fields));
  assert.throws(() => captureAlipaySigning({ appPrivateKeyPem: pem, signingProvider: { publicKeyPem: local.publicKeyPem, sign: async value => local.sign(value) } }));
});
