import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { designerSessionCandidateMigration } from "./designer-session-candidate.ts";
import { designerReferenceSql } from "./designer-reference-sql.ts";
import { designerInputTerminationSql } from "./designer-input-termination-sql.ts";

/** Additive flow extension. Never installed by HTTP startup and never rewrites
 * the historical 0117 or 0138 ledgers, dialogue records or paid call evidence. */
export const designerGenerationSql = `
create schema designer_generation;
create table designer_generation.schema_version (
 version integer primary key check(version=1), checksum text not null check(checksum ~ '^[a-f0-9]{64}$')
);
create table designer_generation.intents (
 id uuid primary key references ai_designer_turns(id) on delete restrict,
 user_id uuid not null, session_id uuid not null,
 expected_version integer not null check(expected_version>0),
 expected_price_version text not null check(length(expected_price_version) between 1 and 100),
 scope_hash text not null check(scope_hash ~ '^[a-f0-9]{64}$'),
 state text not null default 'pending' check(state in('pending','admitted','rejected','needs_clarification')),
 task_id uuid references ai_designer_generations(id) on delete restrict,
 failure_code text,
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 foreign key(session_id,user_id) references ai_designer_sessions(id,user_id) on delete restrict,
 check ((state='pending' and task_id is null and failure_code is null)
  or (state='admitted' and task_id=id and failure_code is null)
  or (state='rejected' and task_id is null and failure_code is not null and failure_code ~ '^AI_[A-Z0-9_]+$')
  or (state='needs_clarification' and task_id is null and failure_code is null))
);
create unique index designer_generation_one_pending on designer_generation.intents(session_id) where state='pending';
create index designer_generation_intent_latest on designer_generation.intents(session_id,created_at desc,id desc);
create function designer_generation.guard_intent() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' then raise exception 'AI_DESIGNER_INTENT_IMMUTABLE'; end if;
 if TG_OP='INSERT' then
  if NEW.state<>'pending' or not exists(select 1 from ai_designer_turns t
   where t.id=NEW.id and t.user_id=NEW.user_id and t.session_id=NEW.session_id
    and t.expected_version=NEW.expected_version and t.state='queued') then raise exception 'AI_DESIGNER_INTENT_INVALID'; end if;
 else
  if OLD.state<>'pending' or NEW.state='pending'
   or (NEW.id,NEW.user_id,NEW.session_id,NEW.expected_version,NEW.expected_price_version,NEW.scope_hash,NEW.created_at)
     is distinct from (OLD.id,OLD.user_id,OLD.session_id,OLD.expected_version,OLD.expected_price_version,OLD.scope_hash,OLD.created_at)
   then raise exception 'AI_DESIGNER_INTENT_IMMUTABLE'; end if;
  if NEW.state='admitted' and not exists(select 1 from ai_designer_generations g
   where g.id=NEW.id and g.user_id=NEW.user_id and g.session_id=NEW.session_id
    and g.session_version=NEW.expected_version+1) then raise exception 'AI_DESIGNER_INTENT_RECEIPT_INVALID'; end if;
 end if;
 return NEW;
end $$;
create trigger designer_generation_intent_guard before insert or update or delete on designer_generation.intents
 for each row execute function designer_generation.guard_intent();
alter table designer_generation.intents enable row level security;
create policy designer_generation_intent_owner on designer_generation.intents using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
${designerReferenceSql}
${designerInputTerminationSql}
`;
export const designerGenerationChecksum = createHash("sha256").update(designerGenerationSql).digest("hex");

export async function verifyDesignerGenerationSchema(database: QueryExecutor): Promise<void> {
  const rows = (await database.query<{ version: number; checksum: string }>("select version,checksum from designer_generation.schema_version")).rows;
  if (rows.length !== 1 || rows[0]?.version !== 1 || rows[0]?.checksum !== designerGenerationChecksum) {
    throw Object.assign(Error("设计生成流程未安装"), { code: "AI_DESIGNER_GENERATION_FLOW_SCHEMA_REQUIRED", statusCode: 503 });
  }
}

export async function installDesignerGenerationSchema(database: Database): Promise<void> {
  await database.run(async tx => {
    await tx.query("set local lock_timeout='5s'; set local statement_timeout='30s'; set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    const baseline = (await tx.query<{ checksum: string }>("select checksum from app_schema_migrations where id=$1", [designerSessionCandidateMigration.id])).rows;
    if (baseline.length !== 1 || baseline[0]?.checksum !== designerSessionCandidateMigration.checksum) throw Error("DESIGNER_GENERATION_BASELINE_REQUIRED");
    const found = (await tx.query("select to_regnamespace('designer_generation') is not null present")).rows[0]?.present;
    if (found === true) { await verifyDesignerGenerationSchema(tx); return; }
    if (found !== false) throw Error("DESIGNER_GENERATION_SCHEMA_REQUIRED");
    await tx.query(designerGenerationSql);
    await tx.query("insert into designer_generation.schema_version(version,checksum) values(1,$1)", [designerGenerationChecksum]);
    await verifyDesignerGenerationSchema(tx);
  });
}
