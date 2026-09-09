import assert from 'node:assert/strict';
import test from 'node:test';
import { createSpikeWorkspace } from '../src/workspace.ts';
import { createMobileApiClient } from '../../../src/platform/network/apiClient.ts';

const orderId = '93000000-0000-4000-8000-000000000001', otherId = '93000000-0000-4000-8000-000000000002';
const binding = 'synthetic-isolated-account-a', nextBinding = 'synthetic-isolated-account-b';
const summary = { id: orderId, order_no: 'SYNTHETIC-ORDER-A', status: 'pending_payment', payment_status: 'unpaid', total: 1.25, currency: 'CNY',
  item_count: 0, first_item: null, created_at: '2026-09-09T00:00:00.000Z', updated_at: '2026-09-09T00:00:00.000Z' };
const order = { ...summary, subtotal: 1.25, discount: 0, shipping_fee: 0, order_items: [] };
const account = { profile: { display_name: '测试账号', bio: null, avatar_url: null, version: 1, account_status: 'active', updated_at: null },
  preferences: { auto_save_creations: true, publish_public_by_default: false, personalized_recommendations: false, analytics_consent: false,
    discoverable_profile: false, version: 1, updated_at: null }, exports: [], deletion: null };

function harness() {
  const state = { binding, signedIn: true, account: structuredClone(account), page: { items: [summary], next_cursor: null, has_more: false },
    order: structuredClone(order), accountGate: null, orderGate: null, failOrders: false, cancelLogin: false, reads: [] };
  const session = () => state.signedIn ? { accessToken: `synthetic-token:${state.binding}`, sessionBinding: state.binding } : null;
  const auth = {
    async readSummary() { return { present: state.signedIn, sessionBinding: state.signedIn ? state.binding : null, expiresAt: null }; },
    async signIn() { if (state.cancelLogin) throw Error('synthetic browser cancellation'); state.binding = nextBinding; state.signedIn = true; },
    async signOut() { state.signedIn = false; }, async clearLocalSession() { state.signedIn = false; },
  };
  const client = createMobileApiClient({ configuration: { status: 'configured', baseUrl: 'https://api.example.test/app-api', timeoutMs: 2000 },
    metadata: { platform: 'android', version: 'test' }, sessionProvider: { readAccessSession: async () => session(), readAccessToken: async () => session()?.accessToken ?? null,
      recoverAccessToken: async () => null, recoverAccessSession: async () => null },
    fetchImplementation: async (url, init) => {
      const path = new URL(url).pathname; state.reads.push({ path, method: init.method, authorization: new Headers(init.headers).get('Authorization') });
      assert.equal(init.method, 'GET', 'Opening the test workspace must never create an order or payment');
      let body;
      if (path.endsWith('/api/account')) { if (state.accountGate) await state.accountGate; body = state.account; }
      else if (path.endsWith('/api/orders')) { if (state.failOrders) throw Error('synthetic offline'); body = state.page; }
      else if (path.endsWith(`/api/orders/${orderId}`)) { if (state.orderGate) await state.orderGate; body = state.order; }
      else throw Error('Unexpected endpoint');
      return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'synthetic-request-0001' } });
    },
  });
  return { state, workspace: createSpikeWorkspace(auth, client) };
}
test('restore verifies the account then lists its server orders; selecting reads the exact order without writes', async () => {
  const { state, workspace } = harness(); await workspace.restore();
  assert.equal(workspace.getState().binding, binding); assert.equal(workspace.getState().orders[0].total, 1.25);
  await workspace.openOrder(orderId); assert.equal(workspace.getState().order.id, orderId);
  assert.ok(state.reads.every(read => read.authorization === `Bearer synthetic-token:${binding}`));
  const count = state.reads.length; await workspace.openOrder(otherId); assert.equal(state.reads.length, count);
  workspace.dispose();
});
test('an unregistered local session never loads protected orders', async () => {
  const { state, workspace } = harness(); state.signedIn = false; await workspace.restore();
  assert.equal(state.reads.length, 0); assert.equal(workspace.getState().binding, null); workspace.dispose();
});
test('a changed actual credential binding blocks the old account order read before HTTP', async () => {
  const { state, workspace } = harness(); await workspace.restore(); const count = state.reads.length;
  state.binding = nextBinding; await workspace.openOrder(orderId);
  assert.equal(state.reads.length, count); assert.equal(workspace.getState().binding, null); assert.equal(workspace.getState().order, null); workspace.dispose();
});
test('a delayed account response cannot populate an unmounted workspace', async () => {
  const { state, workspace } = harness(); let release; state.accountGate = new Promise(resolve => { release = resolve; });
  const result = workspace.restore(); await new Promise(setImmediate); assert.equal(state.reads.length, 1);
  workspace.dispose(); release(); await result;
  assert.equal(workspace.getState().binding, null); assert.equal(workspace.getState().orders.length, 0);
});
test('switching accounts retires the payment recovery owner and rejects a delayed previous order read', async () => {
  const { state, workspace } = harness(); await workspace.restore(); const owner = workspace.getPaymentRecoveryOwner();
  let release; state.orderGate = new Promise(resolve => { release = resolve; });
  const old = workspace.openOrder(orderId); await new Promise(setImmediate); assert.ok(state.reads.some(item => item.path.endsWith(orderId)));
  await workspace.signIn(); release(); await old;
  assert.equal(workspace.getState().binding, nextBinding); assert.equal(workspace.getState().order, null);
  assert.equal(owner.matches(binding), false); workspace.dispose();
});
test('cancelled login hides protected data until the preserved account is verified again', async () => {
  const { state, workspace } = harness(); await workspace.restore(); state.cancelLogin = true; await workspace.signIn();
  assert.equal(workspace.getState().binding, null); assert.equal(state.signedIn, true);
  await workspace.restore(); assert.equal(workspace.getState().binding, binding); workspace.dispose();
});
test('non-active accounts cannot reach the test payment workspace', async () => {
  const { state, workspace } = harness(); state.account.profile.account_status = 'deletion_scheduled'; await workspace.restore();
  assert.equal(workspace.getState().binding, null); assert.equal(state.reads.length, 1); workspace.dispose();
});
test('a mismatched order response is rejected instead of selecting a different payable order', async () => {
  const { state, workspace } = harness(); await workspace.restore(); state.order.id = otherId; await workspace.openOrder(orderId);
  assert.equal(workspace.getState().order, null); assert.ok(workspace.getState().error); workspace.dispose();
});
test('offline orders remain retryable and opening/closing an order preserves only the original payment reference', async () => {
  const { state, workspace } = harness(); state.failOrders = true; await workspace.restore();
  assert.equal(workspace.getState().binding, binding); assert.ok(workspace.getState().error); assert.deepEqual(workspace.getState().orders, []);
  state.failOrders = false; await workspace.loadOrders(); await workspace.openOrder(orderId);
  const owner = workspace.getPaymentRecoveryOwner(), reference = { sessionBinding: binding, intent: { orderId, provider: 'alipay', idempotencyKey: otherId }, creationUnconfirmed: true };
  owner.save(orderId, reference); workspace.closeOrder(); await workspace.openOrder(orderId);
  assert.deepEqual(workspace.getPaymentRecoveryOwner().read(orderId), reference); await workspace.signOut(); assert.equal(owner.read(orderId), null); workspace.dispose();
});
