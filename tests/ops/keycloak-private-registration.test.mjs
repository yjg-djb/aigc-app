import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { registerPrivate, loopbackTransport, readSecretFrame } from '../../ops/mobile-candidate/keycloak-private-registration.mjs';

const targetId = '11111111-1111-4111-8111-111111111111';
const adminId = '22222222-2222-4222-8222-222222222222';
const adminName = 'alipay-recovery-' + 'b'.repeat(24);
const secret = 'a'.repeat(64);
const options = { realm: 'alipay-local-rehearsal', adminName, secret };

function server({ failure, preexisting = false, revocationFails = false, oldTokenFails = true, targetValue } = {}) {
  let target = preexisting ? { id: targetId, clientId: 'ido-alipay-spike-release', enabled: true } : undefined;
  let revoked = false;
  if (targetValue) target = structuredClone(targetValue);
  const events = [];
  const request = async (path, method = 'GET', data) => {
    if (path.endsWith('/token')) {
      events.push('token');
      return revoked ? { status: 401 } : { status: 200, value: { access_token: 'TEST_ADMIN_TOKEN', expires_in: 60 } };
    }
    if (revoked && oldTokenFails) return { status: 401 };
    if (path.includes('/master/clients')) {
      if (method === 'DELETE') {
        events.push('revoke'); if (revocationFails) throw new Error('network');
        revoked = true; return { status: 204 };
      }
      return { status: 200, value: [{ id: adminId, clientId: adminName }] };
    }
    if (method === 'POST') {
      events.push('create'); target = { ...structuredClone(data), id: targetId };
      if (failure === 'unknown-create') throw new Error('lost response');
      return { status: 201 };
    }
    if (method === 'PUT') {
      events.push('enable'); target = { ...structuredClone(data), id: targetId };
      if (failure === 'wrong-readback') target.redirectUris = ['attacker://callback'];
      if (failure === 'enable') throw new Error('lost response');
      return { status: 204 };
    }
    if (method === 'DELETE') {
      events.push('delete-target'); target = undefined; return { status: 204 };
    }
    return { status: 200, value: path.includes('?') ? (target ? [target] : []) : target };
  };
  return { request, events, target: () => target };
}

test('creates only the disabled target, verifies enablement, then revokes', async () => {
  const s = server(); const report = await registerPrivate({ ...options, request: s.request });
  assert.equal(report.status, 'private-registration-revoked');
  assert.deepEqual(s.events, ['token', 'create', 'enable', 'revoke', 'token']);
  assert.equal(s.target().enabled, true);
  assert.ok(!JSON.stringify(report).includes(secret) && !JSON.stringify(report).includes('TEST_ADMIN_TOKEN'));
});

test('existing target is never overwritten or deleted', async () => {
  const s = server({ preexisting: true }); const report = await registerPrivate({ ...options, request: s.request });
  assert.equal(report.clientRegistered, false); assert.equal(report.adminRevoked, true);
  assert.ok(!s.events.includes('create') && !s.events.includes('delete-target'));
  assert.equal(s.target().enabled, true);
});

for (const failure of ['enable', 'wrong-readback']) test(`${failure} removes only our confirmed client and revokes`, async () => {
  const s = server({ failure }); const report = await registerPrivate({ ...options, request: s.request });
  assert.equal(report.clientRegistered, false); assert.equal(report.targetRemovedOnFailure, true);
  assert.equal(report.adminRevoked, true); assert.equal(report.handoffRequired, false);
  assert.ok(s.events.indexOf('delete-target') < s.events.indexOf('revoke'));
});

test('unknown create result never retries creation or guesses an ID to delete', async () => {
  const s = server({ failure: 'unknown-create' }); const report = await registerPrivate({ ...options, request: s.request });
  assert.equal(report.handoffRequired, true); assert.equal(report.adminRevoked, true);
  assert.equal(report.uncertainCreateReadback, 'exact-disabled-client');
  assert.equal(s.events.filter(x => x === 'create').length, 1);
  assert.ok(!s.events.includes('delete-target'));
});

test('revocation failure cannot produce success', async () => {
  const s = server({ revocationFails: true }); const report = await registerPrivate({ ...options, request: s.request });
  assert.equal(report.clientRegistered, true); assert.equal(report.adminRevoked, false);
  assert.equal(report.handoffRequired, true); assert.equal(report.status, 'private-registration-failed');
});

test('old tokens must be rejected even after a bounded expiry wait', async () => {
  const s = server({ oldTokenFails: false }); let waited;
  const report = await registerPrivate({ ...options, request: s.request, now: () => 10, sleep: async ms => { waited = ms; } });
  assert.equal(waited, 62000); assert.equal(report.adminRevoked, false);
  assert.equal(report.handoffRequired, true);
});

test('secrets and unreviewed realms are rejected before network access', async () => {
  for (const changed of [{ realm: 'master' }, { secret: secret + '\n' }, { adminName: 'admin' }]) {
    await assert.rejects(registerPrivate({ ...options, ...changed, request: () => assert.fail('network called') }));
  }
});

test('loopback transport disallows redirect following and uses request deadlines', async () => {
  const request = loopbackTransport(async (url, init) => {
    assert.equal(url, 'http://127.0.0.1:8080/admin/realms/x/clients');
    assert.equal(init.redirect, 'error'); assert.ok(init.signal instanceof AbortSignal);
    return new Response('{}', { status: 200 });
  });
  await request('/admin/realms/x/clients');
  await assert.rejects(request('https://example.com'));
  await assert.rejects(request('/admin/../realms/x'));
});

test('secret frame requires exactly one ASCII secret followed by EOF', async () => {
  assert.equal(await readSecretFrame(Readable.from([Buffer.from(secret + '\n')])), secret);
  for (const value of [secret, secret + '\r\n', secret + '\n\n', 'g'.repeat(64) + '\n', secret + '\nX']) {
    await assert.rejects(readSecretFrame(Readable.from([Buffer.from(value)])));
  }
  await assert.rejects(readSecretFrame(Readable.from([Buffer.concat([Buffer.alloc(64, 0xe1), Buffer.from('\n')])])));
});

test('recovery observes the confirmed configuration and only revokes, never creates or enables', async () => {
  const fixture = server();
  await registerPrivate({ ...options, request: fixture.request });
  for (const enabled of [true, false]) {
    const s = server({ targetValue: { ...fixture.target(), enabled } });
    const receipt = await registerPrivate({ ...options, request: s.request, reconcileOnly: true });
    assert.equal(receipt.clientRegistered, enabled);
    assert.equal(receipt.clientSafe, true); assert.equal(receipt.adminRevoked, true);
    assert.deepEqual(s.events, ['token', 'revoke', 'token']);
  }
});

test('recovery accepts absent target without creating it, and rejects mismatched existing target', async () => {
  for (const preexisting of [false, true]) {
    const s = server({ preexisting });
    const receipt = await registerPrivate({ ...options, request: s.request, reconcileOnly: true });
    assert.equal(receipt.clientRegistered, false);
    assert.equal(receipt.clientSafe, !preexisting);
    assert.equal(receipt.adminRevoked, true);
    assert.deepEqual(s.events, ['token', 'revoke', 'token']);
  }
});
