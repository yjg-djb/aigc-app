// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { installAiOperationsCandidate } from "../../server/candidates/ai-operations-maintenance.ts";
import { aiOperationsChecksum } from "../../server/storage/postgres/ai-operations-schema.ts";

const url=process.env.AI_OPERATIONS_TEST_DATABASE_URL;
if(url!==undefined&&url!=="postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app")throw Error("ISOLATED_AI_OPERATIONS_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("inactive operations installation on exact business0138",()=>{
  let admin:Database,db:Database;
  const name=`ai_ops_install_${randomUUID().replaceAll("-","")}`;
  beforeAll(async()=>{admin=createPostgresDatabase({connectionString:url!});await admin.query(`create database ${name}`);
    const connection=new URL(url!);connection.pathname=`/${name}`;db=createPostgresDatabase({connectionString:connection.toString()});
  });
  afterAll(async()=>{await db?.close();if(admin){await admin.query(`drop database if exists ${name}`);await admin.close();}});
  it("refuses a missing baseline before creating any operations schema",async()=>{
    await expect(installAiOperationsCandidate(db)).rejects.toThrow("AI_OPERATIONS_0138_BASELINE_REQUIRED");
    expect((await db.query("select to_regnamespace('ai_operations') is null absent")).rows[0]?.absent).toBe(true);
  });
  it("installs atomically, remains disabled and preserves the exact business ledger on replay",async()=>{
    await applyPostgresMigrations(db,tryOnAppRuntimeMigrations);
    await db.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql","utf8"));
    await applyPostgresMigrations(db,designerOrderIntentsMigrations);
    const before=(await db.query("select * from app_schema_migrations order by id")).rows;
    const first=await installAiOperationsCandidate(db);
    expect(first).toEqual({schema:"ai_operations/v1",checksum:aiOperationsChecksum,enabled:false,version:1});
    expect(await installAiOperationsCandidate(db)).toEqual(first);
    expect((await db.query("select * from app_schema_migrations order by id")).rows).toEqual(before);
    expect((await db.query("select * from ai_operations.calls")).rows).toHaveLength(0);
    expect((await db.query("select * from ai_operations.bindings")).rows).toHaveLength(0);
    // A different schema cannot be silently repaired or treated as the same deployment.
    await db.query("update ai_operations.schema_version set checksum=$1",["0".repeat(64)]);
    await expect(installAiOperationsCandidate(db)).rejects.toThrow("AI_OPERATIONS_SCHEMA_REQUIRED");
    expect((await db.query("select enabled from ai_operations.settings")).rows[0]?.enabled).toBe(false);
  },30000);
});
