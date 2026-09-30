import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { designerSessionCandidateMigration } from "./designer-session-candidate.ts";

/** Additive draft storage. HTTP startup never installs schema or changes old ledgers. */
export const designerWorkspaceSql = `
create schema designer_workspace;
create table designer_workspace.schema_version (version integer primary key check(version=1), checksum text not null);
create table designer_workspace.drafts (
 session_id uuid primary key, user_id uuid not null,
 text text not null check(length(text)<=240), attributes jsonb not null,
 pending_turn_id uuid,
 revision integer not null check(revision>0), operation_id uuid not null,
 fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'),
 updated_at timestamptz not null default clock_timestamp(),
 foreign key(session_id,user_id) references ai_designer_sessions(id,user_id) on delete cascade
);
alter table designer_workspace.drafts enable row level security;
create policy designer_workspace_owner on designer_workspace.drafts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
create index designer_workspace_owner on designer_workspace.drafts(user_id,updated_at desc,session_id desc);
`;
export const designerWorkspaceChecksum = createHash("sha256").update(designerWorkspaceSql).digest("hex");
export async function verifyDesignerWorkspaceSchema(tx: QueryExecutor) {
  if (!(await tx.query("select to_regclass('designer_workspace.schema_version') is not null present")).rows[0]?.present)
    throw Object.assign(Error("草稿服务尚未启用"), {code:"AI_DESIGNER_DRAFT_SCHEMA_REQUIRED",statusCode:503});
  const rows=(await tx.query<{version:number;checksum:string}>("select version,checksum from designer_workspace.schema_version")).rows;
  if(rows.length!==1||rows[0]?.version!==1||rows[0]?.checksum!==designerWorkspaceChecksum)
    throw Object.assign(Error("草稿服务版本不一致"), {code:"AI_DESIGNER_DRAFT_SCHEMA_REQUIRED",statusCode:503});
}
export async function installDesignerWorkspaceSchema(database: Database) {
  await database.run(async tx=>{
    await tx.query("set local lock_timeout='5s'; set local statement_timeout='30s'; set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)",[1_908_202_608]);
    const rows=(await tx.query<{checksum:string}>("select checksum from app_schema_migrations where id=$1",[designerSessionCandidateMigration.id])).rows;
    if(rows.length!==1||rows[0]?.checksum!==designerSessionCandidateMigration.checksum)throw Error("DESIGNER_WORKSPACE_BASELINE_REQUIRED");
    if((await tx.query("select to_regnamespace('designer_workspace') is not null present")).rows[0]?.present) {await verifyDesignerWorkspaceSchema(tx);return;}
    await tx.query(designerWorkspaceSql);
    await tx.query("insert into designer_workspace.schema_version values(1,$1)",[designerWorkspaceChecksum]);
    await verifyDesignerWorkspaceSchema(tx);
  });
}
