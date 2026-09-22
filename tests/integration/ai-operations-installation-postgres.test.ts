// @vitest-environment node
import { createCipheriv,createDecipheriv,randomBytes,randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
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
  const restoredName=`${name}_restored`,container="ido-ai-operations-test-20260922",python=process.env.AI_OPERATIONS_TEST_PYTHON;
  beforeAll(async()=>{admin=createPostgresDatabase({connectionString:url!});await admin.query(`create database ${name}`);
    const connection=new URL(url!);connection.pathname=`/${name}`;db=createPostgresDatabase({connectionString:connection.toString()});
  });
  afterAll(async()=>{await db?.close();if(admin){await admin.query(`drop database if exists ${restoredName}`);await admin.query(`drop database if exists ${name}`);await admin.close();}});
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
  },30000);
  it.skipIf(!python)("encrypts and restores the same exported0138 snapshot including immutable operations reservations",async()=>{
    expect(execFileSync("docker",["inspect",container,"--format",'{{index .Config.Labels "ido.task"}}'],{encoding:"utf8"}).trim()).toBe("ai-operations-20260922");
    await db.query("insert into ai_operations.bindings(capability,scope,policy_sha256) values('image','synthetic-image',$1)",["a".repeat(64)]);
    await db.query("update ai_operations.settings set enabled=true");
    await db.query("select ai_operations.reserve('image','synthetic-image',$1,'synthetic-reservation',$1)",["a".repeat(64)]);
    const fingerprint=(database:string,snapshot:string)=>JSON.parse(execFileSync(python!,["tests/fixtures/ai-operations-fingerprint.py",database,snapshot],{encoding:"utf8",timeout:40000}));
    const original=await db.run(async tx=>{
      await tx.query("set transaction isolation level repeatable read read only");
      const id=String((await tx.query("select pg_export_snapshot() id")).rows[0]?.id);
      const state=fingerprint(name,id);
      const dump=execFileSync("docker",["exec",container,"pg_dump","--format=custom","--no-owner","--no-privileges",`--snapshot=${id}`,"-U","agent_app_test","-d",name],{maxBuffer:32*1024*1024,timeout:40000});
      return {state,dump};
    });
    expect(original.state.operationsTables).toBe(4);
    const key=randomBytes(32),nonce=randomBytes(12),aad=Buffer.from(name),cipher=createCipheriv("aes-256-gcm",key,nonce);
    cipher.setAAD(aad);const sealed=Buffer.concat([cipher.update(original.dump),cipher.final()]),tag=cipher.getAuthTag();
    const decipher=createDecipheriv("aes-256-gcm",key,nonce);decipher.setAAD(aad);decipher.setAuthTag(tag);
    const plain=Buffer.concat([decipher.update(sealed),decipher.final()]);expect(plain.equals(original.dump)).toBe(true);
    await admin.query(`create database ${restoredName}`);
    execFileSync("docker",["exec","-i",container,"pg_restore","--exit-on-error","--no-owner","--no-privileges","-U","agent_app_test","-d",restoredName],{input:plain,maxBuffer:1024*1024,timeout:40000});
    const connection=new URL(url!);connection.pathname=`/${restoredName}`;const restored=createPostgresDatabase({connectionString:connection.toString()});
    try{
      const recovered=await restored.run(async tx=>{await tx.query("set transaction isolation level repeatable read read only");
        return fingerprint(restoredName,String((await tx.query("select pg_export_snapshot() id")).rows[0]?.id));});
      expect(recovered).toEqual(original.state);
      expect((await restored.query("select intent from ai_operations.calls")).rows).toEqual([{intent:"synthetic-reservation"}]);
      await expect(restored.query("delete from ai_operations.calls")).rejects.toThrow("AI_OPERATIONS_LEDGER_IMMUTABLE");
      expect(await installAiOperationsCandidate(restored)).toMatchObject({checksum:aiOperationsChecksum,enabled:true});
    }finally{await restored.close();key.fill(0);plain.fill(0);original.dump.fill(0);}
  },120000);
  it("refuses changed operations schema instead of repairing it or resetting usage",async()=>{
    // A different schema cannot be silently repaired or treated as the same deployment.
    const before=(await db.query("select * from ai_operations.settings")).rows;
    await db.query("update ai_operations.schema_version set checksum=$1",["0".repeat(64)]);
    await expect(installAiOperationsCandidate(db)).rejects.toThrow("AI_OPERATIONS_SCHEMA_REQUIRED");
    expect((await db.query("select * from ai_operations.settings")).rows).toEqual(before);
  },30000);
});
