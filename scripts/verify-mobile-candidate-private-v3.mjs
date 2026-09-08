import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { verifyCandidateV3 } from './verify-mobile-candidate-v3.mjs';
import { candidateOidcClient } from './mobile-candidate-oidc.ts';

const hash = b => createHash('sha256').update(b).digest('hex');
async function modulePin(input) {
  assert.match(input.sha256, /^[a-f0-9]{64}$/);
  assert.equal(hash(await readFile(input.path)), input.sha256, 'A4_ADMIN_MODULE_HASH_MISMATCH');
  return import(pathToFileURL(input.path).href);
}

/** Public config contains only fixed paths/hashes/scope. No credentials may enter it. */
export async function verifyPrivateCandidateV3(input) {
  const identity = await modulePin(input.adminIdentityModule), oidcModule = await modulePin(input.adminOidcModule);
  const pageModule = await modulePin(input.pageModule);
  const report = await verifyCandidateV3({ ...input, apiEntry: 'private-operations',
    realmExtension: identity.createCandidateAdminRealmExtension(),
  }, async runtime => {
    const client = oidcModule.candidateAdminOidcClient({ issuer: runtime.issuer, origin: runtime.edge.origin, ...runtime.admin }, runtime.edge.fetch);
    const enrolled = await client.enrollTotp();
    input.progress?.('admin-totp-enrolled-waiting-next-window');
    // Keycloak can reject reuse of the code consumed during enrollment. Keep replay protection enabled.
    await new Promise(resolve => setTimeout(resolve, 31000 - Date.now() % 30000));
    const missing = await client.login({ totpSecret: enrolled.totpSecret, otpMode: 'missing' });
    const incorrect = await client.login({ totpSecret: enrolled.totpSecret, otpMode: 'incorrect' });
    const valid = await client.login({ totpSecret: enrolled.totpSecret });
    assert.equal(missing.authorized, false); assert.equal(incorrect.authorized, false); assert.equal(valid.authorized, true);
    const call = async (path, token, expected = 200, body) => {
      const response = await runtime.edge.fetch(runtime.edge.origin + '/mobile-candidate/app-api' + path, {
        method: body ? 'POST' : 'GET', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body ? { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      assert.equal(response.status, expected, `A4_ADMIN_STATUS_${path}`);
      const result = await response.json(); return result.data ?? result;
    };
    const access = valid.tokens.access_token;
    await call('/api/account', access);
    const consumerOidc = candidateOidcClient(runtime.issuer, runtime.edge.fetch);
    const consumer = await consumerOidc.login('candidate-b', runtime.passwords.b);
    const weak = await consumerOidc.login(runtime.admin.username, runtime.admin.password);
    await call('/api/account', weak.access_token);
    const base = '/api/admin/ai-private-recovery', ownership = base + '/ownership-blocks';
    await call(ownership, undefined, 401); await call(ownership, consumer.access_token, 403); await call(ownership, weak.access_token, 403);
    const first = await call(ownership, access);
    assert.equal(first.items.length, 20); assert.ok(first.nextCursor);
    const second = await call(ownership + '?after=' + encodeURIComponent(first.nextCursor), access);
    assert.equal(second.items.length, 6); assert.equal(second.nextCursor, null);
    assert.equal(new Set([...first.items, ...second.items].map(item => item.generationId)).size, 26);
    const items = await call(base, access);
    assert.equal(items.items.length, 1, 'A4_SCOPE_REVIEW_SAMPLE_MISSING');
    const generationId = items.items[0].snapshot.generationId;
    assert.match(generationId, /^[a-f0-9-]{36}$/);
    await call(base + '/' + generationId, access);
    const adminIds = await runtime.sql('app-db', "select user_id from account_roles where role='admin' and active order by user_id;");
    assert.match(adminIds, /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
    const page = await pageModule.verifyPrivateRecoveryPage({ fetch: runtime.edge.fetch, origin: runtime.edge.origin, accessToken: access,
      adminId: adminIds, generationId, legacyIds: [...first.items, ...second.items].map(item => item.generationId),
      revokeAndReadAccount: async ({ generationId: savedGeneration, note }) => {
        assert.equal(savedGeneration, generationId); assert.equal(typeof note, 'string'); assert.ok(note.length >= 8 && note.length <= 500);
        const escapedNote = note.replaceAll("'", "''");
        assert.equal(await runtime.sql('app-db', `select count(*) from ai_private_recovery_reviews where actor_id='${adminIds}' and generation_id='${generationId}' and note='${escapedNote}';`), '1');
        await runtime.sql('app-db', `update account_roles set active=false where user_id='${adminIds}' and role='admin';`);
        await call(ownership, access, 403);
        await call('/api/account', access);
        await call(ownership, access, 403);
        return { reviewPersisted: true, adminRevoked: true, accountSynchronized: true };
      } });
    await call(base + '/' + generationId, access, 403);
    assert.equal(await runtime.sql('app-db', `select active from account_roles where user_id='${adminIds}' and role='admin';`), 'f');
    assert.equal(await runtime.sql('app-db', `select count(*) from ai_private_recovery_reviews where actor_id='${adminIds}';`), '1');
    assert.equal(hash(await readFile(input.adminIdentityModule.path)), input.adminIdentityModule.sha256);
    assert.equal(hash(await readFile(input.adminOidcModule.path)), input.adminOidcModule.sha256);
    assert.equal(hash(await readFile(input.pageModule.path)), input.pageModule.sha256);
    return { mfa: { enrollment: enrolled.evidence, missing: missing.evidence, incorrect: incorrect.evidence, valid: valid.evidence,
      realApiSignatureVerification: true, accountStatus: 200 }, ownershipPageSizes: [20, 6], uniqueLegacyRows: 26,
      anonymousStatus: 401, consumerStatus: 403, passwordOnlyAdminStatus: 403, reviewSavedAndReread: true,
      revokedThenAccountThenAdminStatus: [403, 200, 403], revokedRoleRemainedInactive: true, durableReviews: 1,
      page, helperPins: { identity: input.adminIdentityModule.sha256, oidc: input.adminOidcModule.sha256,
        page: input.pageModule.sha256, pageSourceCommit: input.pageModule.toolsCommit },
      scope: input.apiEnvironment.CANDIDATE_PRIVATE_OPERATIONS_SCOPE };
  });
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected a public pinned config JSON path');
  const input = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const report = await verifyPrivateCandidateV3({ ...input, progress: event => console.log(JSON.stringify({ event })) });
  console.log(JSON.stringify({ status: report.status, reportPath: report.reportPath }));
}
