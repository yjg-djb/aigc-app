import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { readPostgresSchemaGate } from "./runtime-schema-gate.ts";
import { designerOrderIntentsMigrations } from "../../candidates/designer-order-intents-migrations.ts";

/** Explicit migration candidate, never applied by service startup.
 * Old assets, rights references, review receipts and expiry dates remain immutable.
 * Personal uploads and generated private results keep their existing retention.
 */
const sql = `
create schema company_asset_lifecycle;
create table company_asset_lifecycle.schema_version(version integer primary key check(version=1),checksum text not null check(checksum ~ '^[a-f0-9]{64}$'));
alter table ai_agent_company_assets alter column expires_at drop not null;
alter table ai_agent_company_assets add constraint company_asset_managed_retention check (
 (expires_at is null) = coalesce(source_json::jsonb->>'retention'='until_revoked',false)
 and (expires_at is not null or (source_json::jsonb ? 'expiresAt' and source_json::jsonb->'expiresAt'='null'::jsonb))
);
create or replace view ai_agent_media_sources as
 select r.user_id,r.generation_id,null::uuid as company_asset_id,r.object_key,r.sha256,r.byte_length,r.content_type,r.storage_identity,r.expires_at,null::text as rights_ref
 from ai_private_results r join profiles p on p.id=r.user_id join ai_generation_jobs j on j.id=r.generation_id and j.user_id=r.user_id
 where r.state='active' and r.expires_at>clock_timestamp() and p.account_status='active' and j.status='completed'
 and j.storage_path=r.object_key and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
 union all
 select a.user_id,null::uuid,a.id,a.object_key,a.sha256,a.byte_length,a.content_type,a.storage_identity,a.expires_at,a.rights_ref
 from ai_agent_company_assets a join profiles p on p.id=a.user_id join ai_agent_safety_reviews r on r.data_id=a.review_data_id
 where a.state='available' and (a.expires_at is null or a.expires_at>clock_timestamp()) and p.account_status='active'
 and r.state='completed' and r.decision='allow' and r.purpose='company_asset' and r.sha256=a.sha256
 and r.input_sha256=encode(sha256(convert_to(a.source_json,'UTF8')),'hex');
`;
export const managedCompanyAssetsChecksum = createHash("sha256").update(sql).digest("hex");

/** A separately versioned private-media extension, like ai_operations. It does
 * not change the public order API or pretend to advance its 0138 ledger. */
export async function verifyManagedCompanyAssets(database: QueryExecutor, optional = false) {
  const found = (await database.query("select to_regnamespace('company_asset_lifecycle') is not null present")).rows;
  if (found.length !== 1 || typeof found[0]?.present !== "boolean") throw Error("COMPANY_ASSET_SCHEMA_REQUIRED");
  if (!found[0].present && optional) return;
  if (!found[0].present) throw Error("COMPANY_ASSET_SCHEMA_REQUIRED");
  const rows = (await database.query("select version,checksum from company_asset_lifecycle.schema_version")).rows;
  if (rows.length !== 1 || rows[0]?.version !== 1 || rows[0]?.checksum !== managedCompanyAssetsChecksum) throw Error("COMPANY_ASSET_SCHEMA_REQUIRED");
}
export async function installManagedCompanyAssets(database: Database) {
  await database.run(async tx => {
    await tx.query("set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    if (!(await readPostgresSchemaGate(tx, designerOrderIntentsMigrations, "0138_designer_order_intents")).compatible) throw Error("COMPANY_ASSET_BASELINE_REQUIRED");
    const found = (await tx.query("select to_regnamespace('company_asset_lifecycle') is not null present")).rows[0]?.present;
    if (found === true) { await verifyManagedCompanyAssets(tx); return; }
    if (found !== false) throw Error("COMPANY_ASSET_SCHEMA_REQUIRED");
    await tx.query(sql);
    await tx.query("insert into company_asset_lifecycle.schema_version(version,checksum) values(1,$1)", [managedCompanyAssetsChecksum]);
    await verifyManagedCompanyAssets(tx);
  });
}
