import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../core/database.ts";
import { applyPostgresMigrations } from "../storage/postgres/migrations.ts";
import { heldAppRuntimeMigrations, tryOnAppRuntimeMigrations } from "./agent-app-migrations.ts";

export const heldUpgradePlanSha256 = createHash("sha256").update(JSON.stringify(heldAppRuntimeMigrations.map(({id,checksum})=>({id,checksum})))).digest("hex");
export async function inspectHeldUpgrade(tx: QueryExecutor) {
  const rows=(await tx.query<{id:string;checksum:string}>("select id,checksum from app_schema_migrations order by id")).rows;
  const matches=(expected:typeof tryOnAppRuntimeMigrations)=>rows.length===expected.length && expected.every((m,i)=>m.id===rows[i]?.id && m.checksum===rows[i]?.checksum);
  if(matches(heldAppRuntimeMigrations))return "current";
  if(matches(tryOnAppRuntimeMigrations))return "pending";
  throw Error("AI_HELD_SCHEMA_DRIFT");
}
export async function applyHeldUpgrade(database: Database) {
  await inspectHeldUpgrade(database);
  await applyPostgresMigrations(database,heldAppRuntimeMigrations);
  if(await inspectHeldUpgrade(database)!=="current")throw Error("AI_HELD_SCHEMA_INCOMPLETE");
}
/** Empty candidate only. After any grant/settlement, retain facts and repair forwards. */
export async function rollbackEmptyHeldUpgrade(database: Database) {
  await database.run(async tx=>{
    await tx.query("select pg_advisory_xact_lock(1908202608)");
    if(await inspectHeldUpgrade(tx)==="pending")return;
    await tx.query("lock table ai_agent_held_grants,ai_agent_app_adjudications in access exclusive mode");
    const count=(await tx.query<{n:number}>("select (select count(*) from ai_agent_held_grants)+(select count(*) from ai_agent_app_adjudications) n")).rows[0];
    if(Number(count?.n)!==0)throw Error("AI_HELD_FORWARD_ONLY");
    const originals=(await tx.query<{name:string;definition:string;source_sha256:string}>("select * from ai_agent_held_guard_baselines order by name")).rows;
    if(originals.length!==2)throw Error("AI_HELD_ROLLBACK_BASELINE_MISSING");
    const expected=new Map([["guard_agent_routed_generation","a905e2c707303a2f08c70b515a9b9b4034c3f27886b4189f51f248e5d91d7e2e"],["guard_display_generation_terminal","cb7ae4c5e507354f5016965cdfeff70f4bb28d66ecfbf0fb725a98e2994aba60"]]);
    for(const original of originals){
      if(expected.get(original.name)!==original.source_sha256)throw Error("AI_HELD_ROLLBACK_BASELINE_CHANGED");
      await tx.query(original.definition);
      const source=(await tx.query<{hash:string}>("select encode(sha256(convert_to(prosrc,'UTF8')),'hex') hash from pg_proc where oid=($1||'()')::regprocedure",[original.name])).rows[0];
      if(source?.hash!==original.source_sha256)throw Error("AI_HELD_ROLLBACK_BASELINE_CHANGED");
    }
    for(const table of ["ai_agent_app_adjudications","ai_generation_jobs","ai_credit_reservations","ai_generation_cost_events","ai_private_publications","ai_private_results","ai_agent_private_receipts","ai_display_publications"])
      await tx.query(`drop trigger agent_held_complete on ${table}`);
    await tx.query("drop trigger agent_held_audit_immutable on platform_admin_audit_events");
    await tx.query("drop function adjudicate_agent_held(uuid,uuid,uuid,text)");
    await tx.query("drop table ai_agent_app_adjudications,ai_agent_held_grants,ai_agent_held_guard_baselines");
    for(const name of ["guard_agent_held_immutable","guard_agent_held_adjudication","settle_agent_held_adjudication","check_agent_held_settlement","guard_agent_held_audit"])
      await tx.query(`drop function ${name}()`);
    await tx.query("delete from app_schema_migrations where id=$1",[heldAppRuntimeMigrations.at(-1)!.id]);
    if(await inspectHeldUpgrade(tx)!=="pending")throw Error("AI_HELD_ROLLBACK_INCOMPLETE");
  });
}
