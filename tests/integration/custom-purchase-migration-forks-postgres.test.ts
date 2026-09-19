// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations, type PostgresMigration } from "../../server/storage/postgres/migrations.ts";
import { initializePostgresSchemaGate, readPostgresSchemaGate } from "../../server/storage/postgres/runtime-schema-gate.ts";
import { managementAppRuntimeMigrations,verifyAgentAppSchema } from "../../server/candidates/agent-app-migrations.ts";
import { designerPurchaseVersionMigrations, installDesignerPurchaseVersionCandidate } from "../../server/candidates/designer-purchase-version-migrations.ts";
import { designerDeliveryJobsMigrations, installDesignerDeliveryJobsCandidate } from "../../server/candidates/designer-delivery-jobs-migrations.ts";
import { designerOrderDeliveriesMigrations, installDesignerOrderDeliveriesCandidate } from "../../server/candidates/designer-order-deliveries-migrations.ts";
import { designerOrderIntentsMigrations, installDesignerOrderIntentsCandidate } from "../../server/candidates/designer-order-intents-migrations.ts";
import { createDesignerOrderHostSchemaVerifier } from "../../server/candidates/designer-order-host-schema.ts";
import { designerOrderHostProfileEnvironment } from "../fixtures/designer-order-host-profile.ts";

const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
type HistoricalMigration = { id: string; checksum: string; statements?: string[] };
type History = { name: string; commit: string; migrations: HistoricalMigration[] };

/** SQL snapshots come from the exact commits recorded in the fixture. Unchanged
 * steps reuse current definitions only when both ID and checksum still match. */
async function histories() {
  const fixture = JSON.parse(await readFile(new URL("../fixtures/custom-purchase-histories.json", import.meta.url), "utf8")) as { histories: History[] };
  const current = new Map(managementAppRuntimeMigrations.map(m => [m.id, m]));
  return fixture.histories.map(history => ({ ...history, migrations: history.migrations.map(m => {
    if (m.statements) {
      if (createHash("sha256").update(m.statements.join("")).digest("hex") !== m.checksum) throw Error("HISTORICAL_SQL_CHECKSUM_MISMATCH");
      return { id: m.id, checksum: m.checksum, async up(tx) { for (const sql of m.statements!) await tx.query(sql); } } satisfies PostgresMigration;
    }
    const known = current.get(m.id);
    if (!known || known.checksum !== m.checksum) throw Error(`HISTORICAL_PREFIX_CHANGED:${m.id}`);
    return known;
  }) }));
}

describe.skipIf(!url).sequential("custom purchase historical forks on disposable PostgreSQL databases", () => {
  let admin: Database;
  const branches = new Map<string, { db: Database; name: string; manifest: readonly PostgresMigration[]; actor: string }>();
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! });
    const definitions = [{ name: "current", migrations: managementAppRuntimeMigrations },
      { name: "earlier", migrations: managementAppRuntimeMigrations.slice(0, -1) }, ...await histories()];
    for (const branch of definitions) {
      const name = `purchase_fork_${randomUUID().replaceAll("-", "")}`;
      await admin.query(`create database ${name}`);
      const address = new URL(url!); address.pathname = `/${name}`;
      const db = createPostgresDatabase({ connectionString: address.toString() });
      const actor = randomUUID(); branches.set(branch.name, { db, name, manifest: branch.migrations, actor });
      // The Python task store is a real prerequisite of App 0120, outside its ledger.
      if (branch.migrations.some(m => m.id.startsWith("0120_"))) await db.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", "utf8"));
      await applyPostgresMigrations(db, branch.migrations);
      await db.query("insert into profiles(id,display_name,identity_issuer,identity_subject) values($1::uuid,'Existing consumer','https://synthetic.invalid',$1::text)", [actor]);
    }
  }, 60000);
  afterAll(async () => {
    for (const { db, name } of branches.values()) { await db.close(); await admin.query(`drop database if exists ${name}`); }
    await admin?.close();
  });
  const ledger = async (db: Database) => (await db.query("select id,checksum,applied_at::text from app_schema_migrations order by id")).rows;

  it.each(["current", "commerce", "draft"])("replays the exact %s history without changing checksums, timestamps or existing accounts", async key => {
    const { db, manifest, actor } = branches.get(key)!;
    const before = await ledger(db), account = (await db.query("select * from profiles where id=$1", [actor])).rows;
    expect(await applyPostgresMigrations(db, manifest)).toEqual({ applied: [], current: manifest.map(m => m.id) });
    expect(await ledger(db)).toEqual(before);
    expect((await db.query("select * from profiles where id=$1", [actor])).rows).toEqual(account);
    expect((await readPostgresSchemaGate(db, manifest, manifest.at(-1)!.id)).compatible).toBe(true);
  });

  it.each([["commerce", "draft"], ["draft", "commerce"]])("rejects %s → %s at both executor and runtime gate without rewriting history", async (from, to) => {
    const { db } = branches.get(from)!, target = branches.get(to)!.manifest;
    const before = await ledger(db);
    // Generic slices are supported, but a conflicting 0124 may not be appended.
    const conflict = target.find(m => m.id.startsWith("0124_"))!;
    await expect(applyPostgresMigrations(db, [conflict])).rejects.toThrow("PostgreSQL migration sequence conflict: 0124");
    await expect(initializePostgresSchemaGate(db, target, target.at(-1)!.id)).rejects.toThrow("SCHEMA_LEDGER_PREFIX_INVALID");
    expect(await ledger(db)).toEqual(before);
  });

  it("rolls back both DDL and ledger when a later appended migration fails", async () => {
    const { db, manifest } = branches.get("current")!, before = await ledger(db);
    const sql = "create table purchase_rehearsal_probe (id integer primary key)", fail = "select * from deliberate_missing_purchase_rehearsal_relation";
    const additions = [sql, fail].map((statement, index): PostgresMigration => ({ id: `9${index}00_rehearsal_only`,
      checksum: createHash("sha256").update(statement).digest("hex"), async up(tx) { await tx.query(statement); } }));
    await expect(applyPostgresMigrations(db, [...manifest, ...additions])).rejects.toMatchObject({ code: "42P01" });
    expect(await ledger(db)).toEqual(before);
    expect((await db.query("select to_regclass('public.purchase_rehearsal_probe') probe")).rows[0]).toEqual({ probe: null });
  });

  it("rejects historical checksum drift before running a missing earlier migration", async () => {
    const { db, manifest } = branches.get("current")!, before = await ledger(db);
    let invoked = false;
    const probe: PostgresMigration = { id: "0000_rehearsal_only", checksum: "a".repeat(64), async up(tx) {
      invoked = true; await tx.query("create table purchase_checksum_probe(id integer)");
    } };
    await expect(db.run(async tx => {
      await tx.query("update app_schema_migrations set checksum=$1 where id=$2", ["0".repeat(64), manifest.at(-1)!.id]);
      const bound: Database = { query: (sql, params) => tx.query(sql, params), run: work => work(tx),
        health: () => db.health(), close: async () => { throw Error("CALLER_OWNS_CONNECTION"); } };
      await applyPostgresMigrations(bound, [probe, ...manifest]);
    })).rejects.toThrow("PostgreSQL migration checksum changed");
    expect(invoked).toBe(false);
    expect(await ledger(db)).toEqual(before);
  });

  it.each(["current", "draft"])("keeps %s management account isolation after a rejected fork", async key => {
    const { db, actor } = branches.get(key)!;
    expect((await db.query("select account_domain from profiles where id=$1", [actor])).rows[0]).toEqual({ account_domain: "consumer" });
    expect((await db.query("select id from management_accounts where id=$1", [actor])).rows).toEqual([]);
    await expect(db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'Synthetic attempted escalation')", [actor])).rejects.toMatchObject({ code: "23514" });
    expect((await db.query("select user_id from platform_admin_role_assignments where user_id=$1", [actor])).rows).toEqual([]);
    expect((await db.query("select relrowsecurity from pg_class where oid='management_accounts'::regclass")).rows[0]).toEqual({ relrowsecurity: true });
  });

  it("rehearses and rolls back 0135, then appends only that candidate to management 0123", async () => {
    const { db } = branches.get("current")!, before = await ledger(db), rollback = Error("rehearsal rollback");
    await expect(verifyAgentAppSchema(db,true,true,true,true,true)).resolves.toBeUndefined();
    await expect(createDesignerOrderHostSchemaVerifier({environment:designerOrderHostProfileEnvironment(),database:db})!.verify()).rejects.toMatchObject({code:"DESIGNER_ORDER_HOST_SCHEMA_REQUIRED"});
    const head = "0135_designer_purchase_versions";
    await expect(installDesignerDeliveryJobsCandidate(db)).rejects.toThrow("DESIGNER_DELIVERY_JOBS_BASELINE_REQUIRED");
    await expect(db.run(async tx => {
      const bound: Database = { query: (sql, params) => tx.query(sql, params), run: work => work(tx),
        health: () => db.health(), close: async () => { throw Error("CALLER_OWNS_CONNECTION"); } };
      expect((await installDesignerPurchaseVersionCandidate(bound)).applied).toEqual([head]);
      expect((await readPostgresSchemaGate(tx, designerPurchaseVersionMigrations, head)).compatible).toBe(true);
      throw rollback;
    })).rejects.toBe(rollback);
    expect(await ledger(db)).toEqual(before);
    expect((await db.query("select to_regclass('designer_purchase_versions') version_table")).rows[0]).toEqual({ version_table: null });
    expect((await installDesignerPurchaseVersionCandidate(db)).applied).toEqual([head]);
    expect((await installDesignerPurchaseVersionCandidate(db)).applied).toEqual([]);
    expect((await ledger(db)).slice(0, before.length)).toEqual(before);
    expect((await readPostgresSchemaGate(db, designerPurchaseVersionMigrations, head)).compatible).toBe(true);
    // The production manifest still declares 0123; installing the candidate is not a transparent runtime upgrade.
    expect(managementAppRuntimeMigrations.at(-1)!.id).toBe("0123_management_account_domains");
    expect((await readPostgresSchemaGate(db, managementAppRuntimeMigrations, "0123_management_account_domains")).compatible).toBe(false);
  });

  it.each(["commerce", "draft", "earlier"])("rejects unsupported %s history before installing 0135", async key => {
    const { db } = branches.get(key)!, before = await ledger(db);
    await expect(installDesignerPurchaseVersionCandidate(db)).rejects.toThrow("DESIGNER_PURCHASE_VERSION_BASELINE_REQUIRED");
    expect(await ledger(db)).toEqual(before);
    expect((await db.query("select to_regclass('designer_purchase_versions') version_table")).rows[0]).toEqual({ version_table: null });
  });
  it("rolls back 0136 DDL and ledger, then appends only 0136 and replays exactly", async () => {
    const { db } = branches.get("current")!, before = await ledger(db), rollback = Error("rollback delivery rehearsal");
    const head = "0136_designer_delivery_jobs";
    await expect(installDesignerOrderDeliveriesCandidate(db)).rejects.toThrow("DESIGNER_ORDER_DELIVERIES_BASELINE_REQUIRED");
    await expect(db.run(async tx => {
      const bound: Database = { query: (sql, params) => tx.query(sql, params), run: work => work(tx), health: () => db.health(), close: async () => {} };
      expect((await installDesignerDeliveryJobsCandidate(bound)).applied).toEqual([head]);
      throw rollback;
    })).rejects.toBe(rollback);
    expect(await ledger(db)).toEqual(before);
    expect((await db.query("select to_regclass('designer_delivery_jobs') jobs")).rows[0]).toEqual({ jobs: null });
    expect((await installDesignerDeliveryJobsCandidate(db)).applied).toEqual([head]);
    expect((await installDesignerDeliveryJobsCandidate(db)).applied).toEqual([]);
    expect((await ledger(db)).slice(0, before.length)).toEqual(before);
    expect((await readPostgresSchemaGate(db, designerDeliveryJobsMigrations, head)).compatible).toBe(true);
    expect((await readPostgresSchemaGate(db, designerPurchaseVersionMigrations, "0135_designer_purchase_versions")).compatible).toBe(false);
    await expect(installDesignerPurchaseVersionCandidate(db)).rejects.toThrow("DESIGNER_PURCHASE_VERSION_BASELINE_REQUIRED");
  });
  it.each(["commerce", "draft", "earlier"])("rejects unsupported %s history before installing 0136", async key => {
    const { db } = branches.get(key)!, before = await ledger(db);
    await expect(installDesignerDeliveryJobsCandidate(db)).rejects.toThrow("DESIGNER_DELIVERY_JOBS_BASELINE_REQUIRED");
    expect(await ledger(db)).toEqual(before);
    expect((await db.query("select to_regclass('designer_delivery_jobs') jobs")).rows[0]).toEqual({ jobs: null });
  });
  it("rolls back 0137 DDL and ledger, then appends only 0137 and permits exact replay", async () => {
    const { db } = branches.get("current")!, before = await ledger(db), rollback = Error("rollback order delivery rehearsal");
    const head = "0137_designer_order_deliveries";
    await expect(db.run(async tx => {
      const bound: Database = { query:(sql,params)=>tx.query(sql,params),run:work=>work(tx),health:()=>db.health(),close:async()=>{} };
      expect((await installDesignerOrderDeliveriesCandidate(bound)).applied).toEqual([head]); throw rollback;
    })).rejects.toBe(rollback);
    expect(await ledger(db)).toEqual(before);
    expect((await db.query("select to_regclass('designer_order_deliveries') snapshot")).rows[0]).toEqual({ snapshot:null });
    expect((await installDesignerOrderDeliveriesCandidate(db)).applied).toEqual([head]);
    expect((await installDesignerOrderDeliveriesCandidate(db)).applied).toEqual([]);
    expect((await ledger(db)).slice(0,before.length)).toEqual(before);
    expect((await readPostgresSchemaGate(db,designerOrderDeliveriesMigrations,head)).compatible).toBe(true);
    expect((await readPostgresSchemaGate(db,designerDeliveryJobsMigrations,"0136_designer_delivery_jobs")).compatible).toBe(false);
  });
  it.each(["commerce","draft","earlier"])("rejects %s before installing 0137", async key => {
    const { db } = branches.get(key)!, before = await ledger(db);
    await expect(installDesignerOrderDeliveriesCandidate(db)).rejects.toThrow("DESIGNER_ORDER_DELIVERIES_BASELINE_REQUIRED");
    expect(await ledger(db)).toEqual(before);
    expect((await db.query("select to_regclass('designer_order_deliveries') snapshot")).rows[0]).toEqual({ snapshot:null });
  });
  it("rolls back 0138 then installs only the exact append and replays",async()=>{
    const {db}=branches.get("current")!,before=await ledger(db),rollback=Error("0138 rollback");
    await expect(db.run(async tx=>{
      const bound:Database={query:(sql,params)=>tx.query(sql,params),run:work=>work(tx),health:()=>db.health(),close:async()=>{}};
      expect((await installDesignerOrderIntentsCandidate(bound)).applied).toEqual(["0138_designer_order_intents"]);throw rollback;
    })).rejects.toBe(rollback);
    expect(await ledger(db)).toEqual(before);
    expect((await db.query("select to_regclass('designer_order_intents') intents")).rows[0]).toEqual({intents:null});
    expect((await installDesignerOrderIntentsCandidate(db)).applied).toEqual(["0138_designer_order_intents"]);
    expect((await installDesignerOrderIntentsCandidate(db)).applied).toEqual([]);
    expect((await ledger(db)).slice(0,before.length)).toEqual(before);
    expect((await readPostgresSchemaGate(db,designerOrderIntentsMigrations,"0138_designer_order_intents")).compatible).toBe(true);
    // A candidate migration cannot transparently upgrade the existing management
    // host. Its real admission verifier still requires the complete 0123 ledger.
    await expect(verifyAgentAppSchema(db,true,true,true,true,true)).rejects.toMatchObject({code:"AI_AGENT_APP_HOST_SCHEMA_REQUIRED"});
    expect((await readPostgresSchemaGate(db,designerOrderDeliveriesMigrations,"0137_designer_order_deliveries")).compatible).toBe(false);
  });
  it.each(["commerce","draft","earlier"])("rejects %s before installing 0138",async key=>{
    const {db}=branches.get(key)!,before=await ledger(db);
    await expect(installDesignerOrderIntentsCandidate(db)).rejects.toThrow("DESIGNER_ORDER_INTENTS_BASELINE_REQUIRED");expect(await ledger(db)).toEqual(before);
  });
  it("captures one profile and database for repeated candidate host schema checks",async()=>{
    const {db}=branches.get("current")!,before=await ledger(db),environment=designerOrderHostProfileEnvironment(),options={environment,database:db};
    const verifier=createDesignerOrderHostSchemaVerifier(options)!;
    environment.APP_SCHEMA_VERSION="0123_management_account_domains";
    options.database={...db,query:async()=>{throw Error("replacement connection");}};
    expect(verifier.profile.schema).toBe("0138_designer_order_intents");
    for(let pass=0;pass<3;pass++)await expect(verifier.verify()).resolves.toBeUndefined();
    expect((await verifier.read()).compatible).toBe(true);expect(await ledger(db)).toEqual(before);
  });
  it.each(["checksum","missing-head","newer-head"])("fails the shared host verifier closed after %s drift without repairing the ledger",async fault=>{
    const {db}=branches.get("current")!,before=await ledger(db),rollback=Error("restore verifier fault");
    await expect(db.run(async tx=>{
      const verifier=createDesignerOrderHostSchemaVerifier({environment:designerOrderHostProfileEnvironment(),database:tx})!;
      await verifier.verify();
      if(fault==="checksum")await tx.query("update app_schema_migrations set checksum=$1 where id='0138_designer_order_intents'",["0".repeat(64)]);
      if(fault==="missing-head")await tx.query("delete from app_schema_migrations where id='0138_designer_order_intents'");
      if(fault==="newer-head")await tx.query("insert into app_schema_migrations(id,checksum) values('9999_synthetic',$1)",["0".repeat(64)]);
      const damaged=(await tx.query("select id,checksum from app_schema_migrations order by id")).rows;
      await expect(verifier.verify()).rejects.toMatchObject({code:"DESIGNER_ORDER_HOST_SCHEMA_REQUIRED"});expect((await verifier.read()).compatible).toBe(false);
      expect((await tx.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(damaged);throw rollback;
    })).rejects.toBe(rollback);
    expect(await ledger(db)).toEqual(before);
  });
});
