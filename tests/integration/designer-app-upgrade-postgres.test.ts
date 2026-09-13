// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { agentAppRuntimeMigrations, AGENT_APP_SCHEMA } from "../../server/candidates/agent-app-migrations.ts";
import { designerAppUpgradePlan, inspectDesignerAppUpgrade, runDesignerAppUpgrade, rollbackDesignerAppUpgrade } from "../../server/candidates/designer-app-upgrade.ts";
import { readPostgresSchemaGate } from "../../server/storage/postgres/runtime-schema-gate.ts";
import { designerDatabaseSnapshot } from "../../ops/agent-experience/designer-schema.mjs";

const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("0116 → 0117 migration and empty-only rollback", () => {
  let database: ReturnType<typeof createPostgresDatabase>, admin: ReturnType<typeof createPostgresDatabase>;
  let original: unknown;
  const name = `designer_upgrade_${randomUUID().replaceAll("-", "")}`, userId = randomUUID(), plan = designerAppUpgradePlan();
  const options = { expectedPlanSha256: plan.planSha256 }, apply = { ...options, mode: "apply" as const };
  async function snapshot(includeDesigner = false) {
    const names = (await database.query<{ name: string }>("select c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') order by c.relname")).rows;
    const result = [];
    for (const { name: table } of names) {
      if (!includeDesigner && table.startsWith("ai_designer_")) continue;
      if (!/^[a-z_][a-z0-9_]{0,62}$/u.test(table)) throw Error("TEST_RELATION_INVALID");
      const rows = await database.query(`select to_jsonb(t) as row from public.${table} t${table === "app_schema_migrations" && !includeDesigner ? " where id <> '0117_designer_session_candidate'" : ""} order by to_jsonb(t)::text`);
      result.push({ table, rows: rows.rows });
    }
    return result;
  }
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const connection = new URL(url!); connection.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: connection.href });
    await applyPostgresMigrations(database, agentAppRuntimeMigrations);
    // Exact existing Python allowance tables, with already-exhausted limits and
    // an unresolved invocation, make accidental quota resets observable.
    for (const file of ["0005_model_invocation_allowances.sql", "0006_model_allowance_provisions.sql"]) {
      await database.query(await readFile(new URL(`../../ido-ai-engine/backend/migrations/${file}`, import.meta.url), "utf8"));
    }
    await database.query("insert into profiles(id,display_name) values($1,'Synthetic existing owner')", [userId]);
    await database.query("insert into ai_credit_accounts(user_id,available_credits,reserved_credits,lifetime_charged_credits) values($1,97,1,2)", [userId]);
    await database.query("insert into agent_model_allowances(id,policy_sha256,image_limit,vision_limit,image_used,vision_used,expires_at) values('existing-exhausted',$1,3,3,3,3,'2026-09-12T00:00:00Z')", ["a".repeat(64)]);
    await database.query("insert into agent_model_allowance_provisions(allowance_id,plan_sha256,manifest) values('existing-exhausted',$1,'{\"fixed\":true}')", ["b".repeat(64)]);
    await database.query("insert into agent_model_invocations(allowance_id,invocation_sha256,task_id,user_id,project_id,capability,request_sha256,claim_token) values('existing-exhausted',$1,$2,$3,$4,'image',$5,$6)", ["c".repeat(64), randomUUID(), userId, randomUUID(), "d".repeat(64), randomUUID()]);
    original = await snapshot();
  }, 60000);
  afterAll(async () => { await database?.close(); if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } });

  it("rehearses exactly one migration then restores all prior rows and absence of designer tables", async () => {
    expect(plan.additions.map(row => row.id)).toEqual(["0117_designer_session_candidate"]);
    expect((await runDesignerAppUpgrade(database, { ...options, mode: "rehearse" })).state).toBe("rehearsed_and_rolled_back");
    expect((await inspectDesignerAppUpgrade(database)).state).toBe("pending");
    expect(await snapshot(true)).toEqual(original);
  });
  it("rejects changed plan and historical ledger without mutating any data", async () => {
    await expect(runDesignerAppUpgrade(database, { ...apply, expectedPlanSha256: "0".repeat(64) })).rejects.toMatchObject({ code: "DESIGNER_UPGRADE_PLAN_MISMATCH" });
    const first = plan.source[0]!;
    await database.query("update app_schema_migrations set checksum=$1 where id=$2", ["0".repeat(64), first.id]);
    const corrupt = await snapshot(true);
    await expect(runDesignerAppUpgrade(database, apply)).rejects.toMatchObject({ code: "DESIGNER_UPGRADE_TRANSACTION_FAILED" });
    expect(await snapshot(true)).toEqual(corrupt);
    await database.query("update app_schema_migrations set checksum=$1 where id=$2", [first.checksum, first.id]);
    expect(await snapshot(true)).toEqual(original);
  });
  it("rejects a preexisting designer relation instead of adopting or dropping it", async () => {
    await database.query("create table ai_designer_turns (unexpected text)");
    try {
      await expect(runDesignerAppUpgrade(database, apply)).rejects.toMatchObject({ code: "DESIGNER_UPGRADE_TRANSACTION_FAILED" });
      expect((await database.query("select count(*)::int as count from app_schema_migrations")).rows[0]?.count).toBe(116);
    } finally { await database.query("drop table ai_designer_turns"); }
    expect(await snapshot(true)).toEqual(original);
  });
  it("rolls back newly created tables when recording the migration fails", async () => {
    await database.query("create function synthetic_reject_designer_ledger() returns trigger language plpgsql as $$ begin if new.id='0117_designer_session_candidate' then raise exception 'synthetic ledger failure'; end if; return new; end $$; create trigger synthetic_reject_designer_ledger before insert on app_schema_migrations for each row execute function synthetic_reject_designer_ledger()");
    try {
      await expect(runDesignerAppUpgrade(database, apply)).rejects.toMatchObject({ code: "DESIGNER_UPGRADE_TRANSACTION_FAILED" });
      expect((await inspectDesignerAppUpgrade(database)).state).toBe("pending");
      expect(await snapshot(true)).toEqual(original);
    } finally {
      await database.query("drop trigger synthetic_reject_designer_ledger on app_schema_migrations; drop function synthetic_reject_designer_ledger()");
    }
  });
  it("applies once, leaves 0116 incompatible, then reverses only empty 0117 objects", async () => {
    const beforeFingerprint = await designerDatabaseSnapshot(database, name);
    expect((await runDesignerAppUpgrade(database, apply)).state).toBe("applied");
    expect((await runDesignerAppUpgrade(database, apply)).state).toBe("already_current");
    expect((await readPostgresSchemaGate(database, agentAppRuntimeMigrations, AGENT_APP_SCHEMA)).compatible).toBe(false);
    expect(await snapshot()).toEqual(original);
    const upgradedFingerprint = await designerDatabaseSnapshot(database, name);
    expect(upgradedFingerprint.baseline).toEqual(beforeFingerprint.baseline);
    expect(upgradedFingerprint.full.sha256).not.toBe(beforeFingerprint.full.sha256);
    expect((await rollbackDesignerAppUpgrade(database, options)).state).toBe("rolled_back");
    expect((await rollbackDesignerAppUpgrade(database, options)).state).toBe("already_baseline");
    expect((await readPostgresSchemaGate(database, agentAppRuntimeMigrations, AGENT_APP_SCHEMA)).compatible).toBe(true);
    expect(await snapshot(true)).toEqual(original);
    expect(await designerDatabaseSnapshot(database, name)).toEqual(beforeFingerprint);
  });
  it("refuses unknown dependent objects atomically without CASCADE", async () => {
    await runDesignerAppUpgrade(database, apply);
    await database.query("create view synthetic_designer_reference as select id from ai_designer_sessions");
    const before = await snapshot(true);
    await expect(rollbackDesignerAppUpgrade(database, options)).rejects.toMatchObject({ code: "DESIGNER_UPGRADE_ROLLBACK_TRANSACTION_FAILED" });
    expect(await snapshot(true)).toEqual(before);
    expect((await inspectDesignerAppUpgrade(database)).state).toBe("current");
    await database.query("drop view synthetic_designer_reference");
    await rollbackDesignerAppUpgrade(database, options);
    expect(await snapshot(true)).toEqual(original);
  });
  it("preserves new allowance audit even at zero use and refuses downgrade", async () => {
    await runDesignerAppUpgrade(database, apply);
    await database.query("insert into ai_designer_allowances(id,maximum_calls,expires_at,daily_user_limit) values('new-text-six',6,'2026-09-12T00:00:00Z',6)");
    const before = await snapshot(true);
    await expect(rollbackDesignerAppUpgrade(database, options)).rejects.toMatchObject({ code: "DESIGNER_UPGRADE_AUDIT_PRESENT" });
    expect(await snapshot(true)).toEqual(before); expect(await snapshot()).toEqual(original);
  });
  it("preserves a persisted conversation and unknown paid turn without allowing rollback or new quota", async () => {
    const session = randomUUID(), turn = randomUUID();
    await database.query("insert into ai_designer_sessions(id,user_id,create_fingerprint,template_id,template,attributes) values($1,$2,$3,'jacket','{}','{}')", [session, userId, "e".repeat(64)]);
    await database.query("update ai_designer_allowances set used_calls=1 where id='new-text-six'");
    await database.query("insert into ai_designer_turns(id,user_id,session_id,expected_version,fingerprint,message,attributes,input,allowance_id,provider,model,state,failure_code,finished_at) values($1,$2,$3,1,$4,'合成夹克','{}','{}','new-text-six','synthetic','synthetic','outcome_unknown','SYNTHETIC_UNKNOWN',clock_timestamp())", [turn, userId, session, "f".repeat(64)]);
    const before = await snapshot(true);
    await expect(rollbackDesignerAppUpgrade(database, options)).rejects.toMatchObject({ code: "DESIGNER_UPGRADE_AUDIT_PRESENT" });
    expect((await runDesignerAppUpgrade(database, apply)).state).toBe("already_current");
    expect(await snapshot(true)).toEqual(before); expect(await snapshot()).toEqual(original);
  });
  it("refuses an unknown newer ledger without dropping or changing data", async () => {
    await database.query("insert into app_schema_migrations(id,checksum) values('0118_unknown_fixture',$1)", ["a".repeat(64)]);
    const before = await snapshot(true);
    await expect(runDesignerAppUpgrade(database, apply)).rejects.toMatchObject({ code: "DESIGNER_UPGRADE_TRANSACTION_FAILED" });
    await expect(rollbackDesignerAppUpgrade(database, options)).rejects.toMatchObject({ code: "DESIGNER_UPGRADE_ROLLBACK_TRANSACTION_FAILED" });
    expect(await snapshot(true)).toEqual(before);
  });
});
