/** Synthetic-only full schema + real Keycloak identity exercise. Invoked only by the no-network Docker harness. */
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { applyPostgresMigrations } from '../../server/storage/postgres/migrations.ts';
import { designerOrderIntentsMigrations } from '../../server/candidates/designer-order-intents-migrations.ts';
import { aiExperienceReleaseMigrations } from '../../server/candidates/ai-experience-release-migrations.ts';
import { createKeycloakAccountRemoval } from '../../server/integrations/keycloak-native-accounts.ts';
import { claimDueAccountDeletion, eraseAccountData, deferAccountDeletion } from '../../server/storage/postgres/account-deletion-execution.ts';
import { inspectAccountDeletionCompletion, prepareAccountDeletionReplay } from '../../server/storage/postgres/account-deletion-recovery.ts';
import { createAccountDeletionWorker } from '../../server/orchestration/account-deletion-worker.ts';
import { replayAccountDeletions } from '../../server/orchestration/account-deletion-recovery.ts';
import { createAccountDeletionJournal } from '../../server/storage/account-deletion-journal.ts';
import { loadAccountDeletionRecovery } from '../../server/candidates/account-deletion-recovery-runtime.ts';

if (process.env.IDO_SYNTHETIC_RESTORE_REHEARSAL !== 'networkless-local-only' || !existsSync('/state')) throw Error('SYNTHETIC_FIXTURE_REQUIRED');
const action = process.argv[2], root = 'http://localhost:8080', realm = 'synthetic-consumer';
const issuer = 'https://auth.synthetic.invalid/realms/consumer', scope = 'a'.repeat(64);
const clientId = 'synthetic-remover', clientSecret = 'synthetic-only-secret-not-production', password = 'SyntheticPassword-1234';
const db = createPostgresDatabase({ connectionString: 'postgresql://postgres@127.0.0.1:5432/app', maxConnections: 2 });
const remove = createKeycloakAccountRemoval({ baseUrl: root, realm, clientId, clientSecret });
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function request(path, { token, method = 'GET', data } = {}) {
  const response = await fetch(root + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(data ? { 'content-type': 'application/json' } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}), signal: AbortSignal.timeout(15_000) });
  assert.ok(response.status < 300, `SYNTHETIC_IDENTITY_HTTP_${response.status}`);
  const text = await response.text(); return text ? JSON.parse(text) : null;
}
async function tokenFor(realmName, fields) {
  const response = await fetch(`${root}/realms/${realmName}/protocol/openid-connect/token`, { method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields), signal: AbortSignal.timeout(15_000) });
  return { status: response.status, value: await response.json() };
}
async function seedIdentity() {
  const admin = await tokenFor('master', { grant_type: 'password', client_id: 'admin-cli', username: 'synthetic-admin', password });
  assert.equal(admin.status, 200); const token = admin.value.access_token;
  await request('/admin/realms', { token, method: 'POST', data: { realm, enabled: true, sslRequired: 'none', registrationAllowed: false } });
  await request(`/admin/realms/${realm}/clients`, { token, method: 'POST', data: { clientId, secret: clientSecret,
    serviceAccountsEnabled: true, directAccessGrantsEnabled: true, standardFlowEnabled: false, publicClient: false } });
  const [client] = await request(`/admin/realms/${realm}/clients?clientId=${clientId}`, { token });
  const service = await request(`/admin/realms/${realm}/clients/${client.id}/service-account-user`, { token });
  const [manage] = await request(`/admin/realms/${realm}/clients?clientId=realm-management`, { token });
  const role = await request(`/admin/realms/${realm}/clients/${manage.id}/roles/manage-users`, { token });
  await request(`/admin/realms/${realm}/users/${service.id}/role-mappings/clients/${manage.id}`, { token, method: 'POST', data: [role] });
  const users = [];
  for (const label of ['erased', 'retained']) {
    const username = 'synthetic-' + label;
    await request(`/admin/realms/${realm}/users`, { token, method: 'POST', data: { username, enabled: true, firstName: 'Synthetic', lastName: label,
      email: `${label}@synthetic.invalid`, emailVerified: true, credentials: [{ type: 'password', value: password, temporary: false }] } });
    const [user] = await request(`/admin/realms/${realm}/users?username=${username}&exact=true`, { token });
    users.push({ id: randomUUID(), subject: user.id, username, requestId: randomUUID() });
  }
  return users;
}
const recovery = () => loadAccountDeletionRecovery({ ACCOUNT_DELETION_RECOVERY_REQUIRED: 'true',
  ACCOUNT_DELETION_JOURNAL_DIRECTORY: '/state/journal', ACCOUNT_DELETION_JOURNAL_KEY_PATH: '/state/key', ACCOUNT_DELETION_JOURNAL_SCOPE: scope }, db);
async function accountState(user) {
  return (await db.query('select account_status,display_name,identity_issuer,identity_subject,bio from profiles where id=$1', [user.id])).rows[0];
}
async function preserved(user) {
  const queries = ["select * from orders order by id", "select * from profiles where id=$1", "select * from addresses where user_id=$1",
    "select * from creation_projects where user_id=$1", "select id,estimated_credits,billing_price_version,input_fingerprint from ai_generation_jobs order by id"];
  return Promise.all(queries.map(async sql => digest((await db.query(sql, sql.includes('$1') ? [user.id] : [])).rows)));
}
async function assertDeleted(state) {
  const [a, b] = state.users;
  assert.equal((await accountState(a)).account_status, 'deleted');
  assert.equal((await db.query("select count(*)::int n from creation_projects where user_id=$1 and (publication_status<>'deleted' or visibility<>'private')", [a.id])).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int n from ai_private_results where user_id=$1 and state='active'", [a.id])).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int n from addresses where user_id=$1", [a.id])).rows[0].n, 0);
  assert.deepEqual(await preserved(b), state.preserved);
  const denied = await tokenFor(realm, { grant_type: 'password', client_id: clientId, client_secret: clientSecret, username: a.username, password });
  assert.equal(denied.status, 400); assert.equal(denied.value.error, 'invalid_grant');
  assert.equal((await tokenFor(realm, { grant_type: 'password', client_id: clientId, client_secret: clientSecret, username: b.username, password })).status, 200);
}
try {
  let identityReady = false;
  for (let n = 0; n < 120; n++) {
    try { identityReady = (await fetch(root+'/realms/master/.well-known/openid-configuration', { signal: AbortSignal.timeout(500) })).ok; }
    catch { /* Disposable Keycloak is still starting; no account action has begun. */ }
    if (identityReady) break; await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.equal(identityReady, true, 'SYNTHETIC_IDENTITY_NOT_READY');
  if (action === 'seed') {
    chmodSync('/state', 0o700); mkdirSync('/state/journal', { mode: 0o700 });
    writeFileSync('/state/key', randomBytes(32).toString('base64'), { mode: 0o400, flag: 'wx' });
    for (const file of ['0002_creative_profiles.sql', '0003_durable_creative_tasks.sql', '0005_model_invocation_allowances.sql'])
      await db.query(readFileSync(`/repo/ido-ai-engine/backend/migrations/${file}`, 'utf8').replaceAll('\r\n', '\n'));
    await applyPostgresMigrations(db, designerOrderIntentsMigrations);
    for (const [file, install] of [['designer-generation-schema', 'installDesignerGenerationSchema'], ['creative-material-migration', 'installCreativeMaterialSchema'],
      ['agent-output-review-schema', 'installOutputReviewSchema'], ['viewing-history-schema', 'installViewingHistorySchema'],
      ['content-recommendation-schema', 'installContentRecommendationSchema']]) {
      const module = await import(`../../server/storage/postgres/${file}.ts`); await module[install](db);
    }
    await applyPostgresMigrations(db, aiExperienceReleaseMigrations);
    const coverage = createAccountDeletionJournal({ directory: '/state/journal', key: Buffer.from(readFileSync('/state/key', 'ascii'), 'base64'), scope }).initializeCoverage();
    const users = await seedIdentity();
    for (const [index, user] of users.entries()) {
      await db.query("insert into profiles(id,display_name,bio,identity_issuer,identity_subject,account_status) values($1,'Synthetic name','Synthetic private bio',$2,$3,$4)",
        [user.id, issuer, user.subject, index === 0 ? 'deletion_scheduled' : 'active']);
      await db.query("insert into addresses(user_id,recipient,phone,province,city,district,detail) values($1,'Synthetic','13800000000','a','b','c','d')", [user.id]);
      await db.query("insert into creation_projects(user_id,title,publication_status,visibility,published_at) values($1,'Synthetic work','published','public',now())", [user.id]);
      await db.query(`insert into orders(order_no,user_id,subtotal,total,idempotency_key,checkout_request_fingerprint,status,payment_status)
        values($2,$1,10,10,gen_random_uuid(),repeat('a',64),'completed','paid')`, [user.id, 'S'+user.id.slice(0, 16)]);
      const generation = randomUUID(), sha = 'c'.repeat(64);
      await db.run(async tx => {
        await tx.query('set local session_replication_role=replica');
        await tx.query(`insert into ai_generation_jobs(id,user_id,kind,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits,status,image_url,storage_path,retryable,completed_at,attempt_count)
          values($1,$2,'product','synthetic','synthetic','live','synthetic','{}',repeat('d',64),'v1',1,'completed',$4,$3,false,now(),1)`,
          [generation, user.id, `ai-private-results/${user.id}/${generation}/${sha}.png`, `/api/ai/private-results/${generation}/content`]);
        await tx.query(`insert into ai_private_results(generation_id,user_id,state,object_key,sha256,byte_length,content_type,expires_at,storage_identity)
          values($1,$2,'active',$3,$4,100,'image/png','9999-12-31T23:59:59Z',$5)`,
          [generation, user.id, `ai-private-results/${user.id}/${generation}/${sha}.png`, sha, `oss-v1:${'e'.repeat(64)}`]);
      });
    }
    await db.query("insert into account_deletion_requests(id,user_id,subject_hash,scheduled_for) values($1,$2,$3,now()-interval '1 minute')",
      [users[0].requestId, users[0].id, createHash('sha256').update(users[0].id).digest('hex')]);
    writeFileSync('/state/fixture.json', JSON.stringify({ users, coverage, preserved: await preserved(users[1]) }), { mode: 0o600, flag: 'wx' });
    console.log(JSON.stringify({ status: 'synthetic-0149-and-real-keycloak-seeded', coverage, schema: (await db.query('select id from app_schema_migrations order by id desc limit 1')).rows[0].id }));
  } else if (action === 'delete') {
    const events = []; let done; const finished = new Promise(resolve => { done = resolve; });
    const worker = createAccountDeletionWorker({ issuer, recovery: recovery(), claim: () => claimDueAccountDeletion(db),
      erase: async (r, u) => { try { return await eraseAccountData(db, r, u); } catch (error) { console.error('SYNTHETIC_ERASURE_FAILURE', error.code, error.message); throw error; } }, defer: r => deferAccountDeletion(db, r), removeIdentity: s => remove.removeUser(s), maxPerPass: 1,
      report(event) { events.push(event); done(); } });
    worker.start(); await Promise.race([finished, new Promise((_, reject) => setTimeout(() => reject(Error('FIXTURE_WORKER_TIMEOUT')), 30_000).unref())]); await worker.stop();
    assert.equal(events[0].code, 'ACCOUNT_DELETION_COMPLETED', JSON.stringify(events));
    await assertDeleted(JSON.parse(readFileSync('/state/fixture.json', 'utf8')));
    assert.equal((await recovery().journal.entries()).length, 1);
    console.log(JSON.stringify({ status: 'real-worker-deletion-completed-and-journaled', identityApiUsed: true, checkpoint: await recovery().journal.checkpoint() }));
  } else if (action === 'replay') {
    const state = JSON.parse(readFileSync('/state/fixture.json', 'utf8')), r = recovery(), entries = await r.journal.entries();
    assert.equal((await accountState(state.users[0])).account_status, 'deletion_scheduled', 'RESTORED_PRE_DELETION_SNAPSHOT_REQUIRED');
    await assert.rejects(prepareAccountDeletionReplay(db, { ...entries[0].intent, identitySubject: randomUUID() }), /IDENTITY_CONFLICT/);
    const before = await preserved(state.users[1]);
    await assert.rejects(db.run(async tx => {
      await tx.query(`insert into orders(order_no,user_id,subtotal,total,idempotency_key,checkout_request_fingerprint,status,payment_status)
        values('CONFLICT',$1,10,10,gen_random_uuid(),repeat('a',64),'paid','paid')`, [state.users[0].id]);
      const bound = { ...db, run: work => work(tx), query: (s,p) => tx.query(s,p) };
      await prepareAccountDeletionReplay(bound, entries[0].intent);
    }), /BUSINESS_CONFLICT/);
    assert.deepEqual(await preserved(state.users[1]), before);
    const { backup, checkpoint } = JSON.parse(process.env.IDO_AUTHENTICATED_BACKUP_BINDING);
    const replay = () => replayAccountDeletions({ entries, scope, issuer, coverage: r.journal.coverage(), backup, checkpoint,
      assertIsolation: async () => {
        // The outer harness owns network/volume/container checks. This child also refuses any other database.
        assert.equal((await db.query('select current_database() name')).rows[0].name, 'app');
        assert.equal(process.env.IDO_SYNTHETIC_RESTORE_REHEARSAL, 'networkless-local-only');
      }, prepare: intent => prepareAccountDeletionReplay(db, intent), removeIdentity: s => remove.removeUser(s),
      erase: (r,u) => eraseAccountData(db,r,u), verify: async () => assertDeleted(state) });
    await replay(); const again = await replay();
    assert.equal(again.admissionOpened, false); assert.equal(again.replayed, 1);
    console.log(JSON.stringify({ status: 'isolated-real-identity-and-app-replay-passed', idempotent: true,
      deletedCannotLogin: true, retainedCanLogin: true, retainedOrdersAndBillingUnchanged: true,
      privateResultsRevoked: true, worksWithdrawn: true, identityConflictRejected: true, businessConflictRejected: true,
      externalObjectsDeleted: false, admissionOpened: false }));
  } else throw Error('FIXTURE_ACTION_INVALID');
} finally { await db.close(); }
