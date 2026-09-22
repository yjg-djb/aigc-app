import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { accountTargets, passwordAccount, createPasswordAccount } from '../../ops/management/password-account-plan.mjs';

const password = () => `Aa1!${randomBytes(24).toString('hex')}`;
test('all domains support temporary password without email or SMS; management retains MFA', () => {
  for (const target of accountTargets) {
    const value = passwordAccount(target, password());
    assert.equal(value.email, undefined);
    assert.equal(value.emailVerified, false);
    assert.equal(value.credentials[0].temporary, true);
    assert.ok(value.requiredActions.includes('UPDATE_PASSWORD'));
    assert.equal(value.requiredActions.includes('CONFIGURE_TOTP'), target.domain !== 'consumer');
    assert.equal(value.requiredActions.includes('VERIFY_EMAIL'), false);
    assert.equal(value.realmRoles, undefined);
  }
});
test('rejects unapproved target and weak password', () => {
  assert.throws(() => passwordAccount({ ...accountTargets[0] }, password()));
  assert.throws(() => passwordAccount(accountTargets[0], 'password'));
});
test('no overwrite and no POST before durable claim', async () => {
  let writes = 0;
  const target = accountTargets[2];
  await assert.rejects(createPasswordAccount({ target, password: password(),
    request: async (_, method) => { if (method === 'POST') writes++; return { status: 200, value: [{ id: 'existing' }] }; },
    claim: async () => { throw Error('must not claim existing user'); } }));
  await assert.rejects(createPasswordAccount({ target, password: password(),
    request: async (_, method) => { if (method === 'POST') writes++; return { status: 200, value: [] }; },
    claim: async () => false }));
  assert.equal(writes, 0);
});
test('unknown create response is never retried', async () => {
  let writes = 0;
  await assert.rejects(createPasswordAccount({ target: accountTargets[0], password: password(), claim: async () => true,
    request: async (_, method) => { if (method === 'POST') { writes++; throw Error('connection lost'); } return { status: 200, value: [] }; } }));
  assert.equal(writes, 1);
});
test('normalizes Keycloak username case and reports no business role or credential', async () => {
  const target = accountTargets[2], secret = password();
  let created = false;
  const result = await createPasswordAccount({ target, password: secret, claim: async () => true,
    request: async (_, method, payload) => {
      if (method === 'POST') { created = true; assert.equal(payload.credentials[0].value, secret); return { status: 201 }; }
      return { status: 200, value: created ? [{ id: '12345678-1234-1234-1234-123456789abc', username: 'ido_pengpeng',
        enabled: true, emailVerified: false, requiredActions: ['CONFIGURE_TOTP', 'UPDATE_PASSWORD'] }] : [] };
    } });
  assert.equal(result.businessRolesGranted, false);
  assert.equal(JSON.stringify(result).includes(secret), false);
});
