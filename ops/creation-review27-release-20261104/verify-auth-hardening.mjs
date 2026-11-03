/** In-image smoke checks using only ephemeral keys and an in-memory database adapter. */
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function verifyAuthHardening(root) {
  try {
    const load = name => import(pathToFileURL(join(root, name)).href);
    const { createJwtIdentityProvider } = await load('server/engines/identity-provider.ts');
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const kid = 'offline-profile', issuer = 'https://identity.invalid', audience = 'authenticated';
    const provider = createJwtIdentityProvider({ issuer, audience, fetch: async () => new Response(JSON.stringify({
      keys: [{ ...pair.publicKey.export({ format: 'jwk' }), kid, alg: 'ES256' }],
    })) });
    async function principal(claims) {
      const input = [{ alg: 'ES256', kid }, { iss: issuer, aud: audience, sub: 'offline-user', exp: Math.floor(Date.now()/1000)+600, ...claims }]
        .map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
      const signature = sign('sha256', Buffer.from(input), { key: pair.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
      return provider.authenticate(`Bearer ${input}.${signature}`);
    }
    const hidden = await principal({ preferred_username: '+8613800000000' });
    const named = await principal({ preferred_username: '+8613800000000', name: '设计爱好者' });
    assert.equal(hidden.displayName, '用户'); assert.equal(named.displayName, '设计爱好者');
    assert.equal(hidden.accountId, named.accountId);
    const { MOBILE_AUTH_RETENTION } = await load('server/storage/postgres/mobile-auth-retention.ts');
    assert.deepEqual(MOBILE_AUTH_RETENTION, { intervalMs: 60000, batchSize: 5000, smsQuotaMs: 86400000, loginQuotaMs: 600000 });
    const { createMobileNativeAuthRuntime } = await load('server/candidates/mobile-native-auth-runtime.ts');
    let transactions = 0;
    const queries = [], events = [], deletionEvents = [];
    const database = {
      query: async () => ({ rows: [], rowCount: 0 }),
      run: async body => { transactions++; return body({ query: async (sql, params) => {
        queries.push({ sql, params });
        return sql.includes('pg_try_advisory_xact_lock') ? { rows: [{ acquired: true }], rowCount: 1 } : { rows: [], rowCount: 0 };
      } }); },
    };
    const runtime = await createMobileNativeAuthRuntime({
      configuration: { gatewayClientId: 'offline-gateway', gatewaySecret: 'x'.repeat(32), mobileClientId: 'offline-mobile',
        accountsClientId: 'offline-accounts', accountsSecret: 'x'.repeat(32), quotaSecret: new Uint8Array(32).fill(1), sms: null,
        policy: { version: 'offline', termsUrl: 'https://example.invalid/terms', privacyUrl: 'https://example.invalid/privacy' } },
      database, issuer: 'https://identity.invalid/realms/offline', trustedProxyHops: 1,
      send: () => {}, reportRetention: event => events.push(event), reportDeletion: event => deletionEvents.push(event), fetch: async () => { throw new Error('external call'); },
    });
    assert.equal(transactions, 0);
    try { runtime.startRetention(); runtime.startRetention(); await runtime.stop(); }
    finally { await runtime.stop(); }
    // One retention pass and one account-deletion claim (nothing due) under its own advisory lock.
    assert.equal(transactions, 2); assert.equal(runtime.snapshot().retention.stopped, true);
    assert.equal(runtime.snapshot().deletion.stopped, true); assert.equal(runtime.snapshot().deletion.lastResult, 'idle'); assert.deepEqual(deletionEvents, []);
    assert.ok(queries.some(({ sql, params }) => sql.includes('pg_try_advisory_xact_lock') && params?.[0] === 'account-deletion-executor-v1'));
    assert.equal(runtime.snapshot().retention.lastResult, 'completed');
    assert.equal(events[0]?.code, 'MOBILE_AUTH_RETENTION_COMPLETED');
    const deletions = queries.filter(({ sql }) => sql.startsWith('WITH expired'));
    assert.equal(deletions.length, 3);
    assert.deepEqual(deletions.map(({ params }) => params), [[0,5000],[86400000,5000],[600000,5000]]);
    for (const { sql } of deletions) assert.ok(sql.includes('CURRENT_TIMESTAMP') && sql.includes('FOR UPDATE SKIP LOCKED'));
    const bootstrap = readFileSync(join(root,'server/bootstrap.mjs'),'utf8');
    assert.ok(bootstrap.includes('mobileNativeAuth?.stop()'));
    assert.ok(bootstrap.indexOf('mobileNativeAuth?.startRetention()') > bootstrap.indexOf('await runtime.start()'));
  } catch { throw new Error('REVIEW_AUTH_HARDENING_FAILED'); }
}
