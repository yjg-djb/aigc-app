// Inject only into the fixed image helper sharing a verified network=none restore namespace.
import assert from 'node:assert/strict';
import { createPostgresDatabase } from '/app/server/storage/postgres/database.ts';
import { readPostgresSchemaGate } from '/app/server/storage/postgres/runtime-schema-gate.ts';
import { managementAppRuntimeMigrations } from '/app/server/candidates/agent-app-migrations.ts';
import { installDesignerPurchaseVersionCandidate } from '/app/server/candidates/designer-purchase-version-migrations.ts';
import { installDesignerDeliveryJobsCandidate } from '/app/server/candidates/designer-delivery-jobs-migrations.ts';
import { installDesignerOrderDeliveriesCandidate } from '/app/server/candidates/designer-order-deliveries-migrations.ts';
import { installDesignerOrderIntentsCandidate, designerOrderIntentsMigrations } from '/app/server/candidates/designer-order-intents-migrations.ts';

assert.equal(process.env.DATABASE_URL, 'postgres://postgres:isolated-restore@127.0.0.1:5432/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867');
assert.equal(process.env.MANAGEMENT_UPGRADE_WRITERS_STOPPED, 'true');
const mode = process.argv[1]; assert.ok(['rehearse', 'apply', 'replay'].includes(mode));
const db = createPostgresDatabase({ connectionString: process.env.DATABASE_URL, maxConnections: 2 });
const installers = [installDesignerPurchaseVersionCandidate, installDesignerDeliveryJobsCandidate,
  installDesignerOrderDeliveriesCandidate, installDesignerOrderIntentsCandidate];
const expected = designerOrderIntentsMigrations.slice(123).map(item => item.id);
try {
  assert.equal(designerOrderIntentsMigrations.length, 127);
  const baseline = mode === 'replay' ? designerOrderIntentsMigrations : managementAppRuntimeMigrations;
  assert.equal((await readPostgresSchemaGate(db, baseline, baseline.at(-1).id)).compatible, true);
  const install = async database => {
    const applied = [];
    for (const step of installers) applied.push(...(await step(database)).applied);
    assert.deepEqual(applied, expected);
    assert.equal((await readPostgresSchemaGate(database, designerOrderIntentsMigrations, '0138_designer_order_intents')).compatible, true);
    return applied;
  };
  if (mode === 'rehearse') {
    const rollback = Error('ISOLATED_REHEARSAL_ROLLBACK');
    try {
      await db.run(async tx => {
        await tx.query("set local lock_timeout='5s'; set local statement_timeout='30s'");
        const bound = { query: (sql, params) => tx.query(sql, params), run: work => work(tx), health: () => db.health(), close: async () => { throw Error('CALLER_OWNS_CONNECTION'); } };
        await install(bound); throw rollback;
      });
    } catch (error) { if (error !== rollback) throw error; }
    assert.equal((await readPostgresSchemaGate(db, managementAppRuntimeMigrations, '0123_management_account_domains')).compatible, true);
  } else if (mode === 'apply') await install(db);
  else assert.deepEqual((await installDesignerOrderIntentsCandidate(db)).applied, []);
  console.log(JSON.stringify({ status: 'isolated-schema-check-passed', mode, schemaCount: mode === 'rehearse' ? 123 : 127 }));
} finally { await db.close(); }
