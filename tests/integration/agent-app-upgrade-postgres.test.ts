// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { privateOperationsRuntimeMigrations } from "../../server/candidates/private-operations-runtime.ts";
import { agentAppUpgradePlan, inspectAgentAppUpgrade, runAgentAppUpgrade } from "../../server/candidates/agent-app-upgrade.ts";
import { readPostgresSchemaGate } from "../../server/storage/postgres/runtime-schema-gate.ts";

const url = process.env.AGENT_UPGRADE_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_upgrade_test:synthetic_only@127.0.0.1:56439/agent_upgrade") throw Error("ISOLATED_AGENT_UPGRADE_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("0102 to 0116 upgrade against isolated PostgreSQL", () => {
  let database: ReturnType<typeof createPostgresDatabase>, admin: ReturnType<typeof createPostgresDatabase>;
  const name = `agent_upgrade_${randomUUID().replaceAll("-", "")}`, plan = agentAppUpgradePlan();
  const options = { mode: "apply" as const, expectedPlanSha256: plan.planSha256 };
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! });
    await admin.query(`create database ${name}`);
    const connection = new URL(url!); connection.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: connection.href });
    await applyPostgresMigrations(database, privateOperationsRuntimeMigrations);
  }, 30000);
  afterAll(async () => {
    await database?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); }
  });

  it("matches the server baseline, runs all fourteen migrations and verifies rollback to the original ledger", async () => {
    expect((await inspectAgentAppUpgrade(database)).state).toBe("pending");
    const result = await runAgentAppUpgrade(database, { ...options, mode: "rehearse" });
    expect(result.state).toBe("rehearsed_and_rolled_back"); expect(result.applied).toHaveLength(14);
    expect((await database.query("select count(*)::int as count from app_schema_migrations")).rows[0]?.count).toBe(102);
    expect((await database.query("select to_regclass('public.ai_agent_app_drafts') as drafts, to_regclass('public.ai_design_confirmations') as confirmations")).rows[0]).toEqual({ drafts: null, confirmations: null });
  });

  it("rejects a changed plan before changing the baseline", async () => {
    await expect(runAgentAppUpgrade(database, { ...options, expectedPlanSha256: "0".repeat(64) })).rejects.toMatchObject({ code: "AGENT_UPGRADE_PLAN_MISMATCH" });
    expect((await inspectAgentAppUpgrade(database)).state).toBe("pending");
  });

  it("refuses a changed historical checksum instead of replaying or repairing migrations", async () => {
    const first = plan.source[0]!;
    await database.query("update app_schema_migrations set checksum=$1 where id=$2", ["0".repeat(64), first.id]);
    try {
      await expect(runAgentAppUpgrade(database, options)).rejects.toMatchObject({ code: "AGENT_UPGRADE_TRANSACTION_FAILED" });
      expect((await database.query("select count(*)::int as count from app_schema_migrations")).rows[0]?.count).toBe(102);
    } finally { await database.query("update app_schema_migrations set checksum=$1 where id=$2", [first.checksum, first.id]); }
  });

  it("rolls back earlier DDL and ledger changes when the last migration fails", async () => {
    await database.query("create table ai_agent_app_drafts(synthetic_failure boolean)");
    try {
      await expect(runAgentAppUpgrade(database, options)).rejects.toMatchObject({ code: "AGENT_UPGRADE_TRANSACTION_FAILED" });
      expect((await inspectAgentAppUpgrade(database)).state).toBe("pending");
      expect((await database.query("select to_regclass('public.ai_design_confirmations') as confirmations")).rows[0]?.confirmations).toBeNull();
    } finally { await database.query("drop table ai_agent_app_drafts"); }
  });

  it("applies the exact additions once and leaves the old runtime correctly incompatible", async () => {
    const result = await runAgentAppUpgrade(database, options);
    expect(result.state).toBe("applied"); expect(result.applied).toEqual(plan.additions.map(row => row.id));
    expect((await inspectAgentAppUpgrade(database)).state).toBe("current");
    expect((await runAgentAppUpgrade(database, options)).state).toBe("already_current");
    expect((await readPostgresSchemaGate(database, privateOperationsRuntimeMigrations, plan.sourceSchema)).compatible).toBe(false);
    expect((await database.query("select count(*)::int as count from app_schema_migrations")).rows[0]?.count).toBe(116);
  });

  it("rejects an unknown newer ledger entry", async () => {
    await database.query("insert into app_schema_migrations(id,checksum) values($1,$2)", ["0117_unknown_fixture", "a".repeat(64)]);
    await expect(runAgentAppUpgrade(database, options)).rejects.toMatchObject({ code: "AGENT_UPGRADE_TRANSACTION_FAILED" });
    expect((await database.query("select count(*)::int as count from app_schema_migrations")).rows[0]?.count).toBe(117);
  });
});
