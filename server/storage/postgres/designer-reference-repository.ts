import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import {isIsolatedAgentDatabase, isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {pruneSchedulerGrants} from "./agent-scheduler-asset-cleanup.ts";
import { requireMaterialAccess } from "./creative-material-repository.ts";
import { materialIds } from "../../context/creative-material.ts";
import type { Database } from "../../core/database.ts";
import type { DesignerReferenceGrant, DesignerReferenceRepository, DesignerReferenceSource } from "../../context/designer-reference.ts";
import { designerError } from "../../context/designer-session.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { createPostgresPrivateResultRepository } from "./ai-private-result-repository.ts";
import { productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";

export function createPostgresDesignerReferenceRepository(database: Database): DesignerReferenceRepository {
  const results = createPostgresPrivateResultRepository(database);
  const isolated = isIsolatedAgentDatabase(database);
  const worker = isAgentSchedulerDatabase(database);
  async function currentGrant(hash: string) {
    const {rows} = await database.query<{item: DesignerReferenceGrant | null}>(
      "select ido_agent_execution.read_designer_reference($1) as item", [hash]);
    return rows[0]?.item ?? null;
  }
  return {
    ...(worker ? {async selectedSources(owner: string, id: string) {
      const {rows} = await database.query<{sources: DesignerReferenceSource[] | null}>(
        "select ido_agent_execution.designer_reference_sources($1,$2,$3,$4,$5,$6) sources", agentExecutionLease(owner,id));
      if (!rows[0]?.sources) throw designerError("REFERENCE_UNAVAILABLE",409);
      return rows[0].sources;
    }} : {}),
    ...(isolated ? {currentGrant} : {}),
    async resolveMaterials(owner,generationId) {
      const row=(await database.query<{ids:unknown}>("select snapshot->'referenceMaterialIds' ids from ai_designer_generations where id=$1::uuid and user_id=$2::uuid",[generationId,owner])).rows[0];
      const sources:DesignerReferenceSource[]=[];
      for(const id of materialIds(row?.ids??[])){
        const material=await requireMaterialAccess(database,owner,id);
        if(!material.contentType.startsWith("image/"))throw designerError("REFERENCE_UNAVAILABLE",409);
        sources.push({kind:"material",material});
      }
      return sources;
    },
    async resolve(owner, generationId): Promise<DesignerReferenceSource | null> {
      privateResultId(owner); privateResultId(generationId);
      const row = (await database.query<{ product_id: string | null; store_id: string | null; previous_task: string | null;
        reference_catalog: { productId: string; storeId: string; address: string | null; variantId?: string | null } | null }>(`
        select d.snapshot->'template'->>'productId' product_id,d.snapshot->'template'->>'storeId' store_id,
          d.snapshot->'referenceCatalog' reference_catalog,
          j.input->'creative_agent'->'creative'->>'source_task_id' previous_task
        from ai_designer_generations d join ai_generation_jobs j on j.id=d.id and j.user_id=d.user_id
        join profiles p on p.id=d.user_id and p.account_status='active'
        where d.id=$1::uuid and d.user_id=$2::uuid and j.status in ('queued','processing')`, [generationId, owner])).rows[0];
      if (!row) throw designerError("REFERENCE_UNAVAILABLE", 409);
      let product: DesignerReferenceSource | null = null;
      if (row.product_id) {
        const catalog = (await database.query<{ id: string; store_id: string; cover_url: string | null }>(`
          select product.id,product.store_id,product.cover_url from products product join stores store on store.id=product.store_id
          where product.id=$1::uuid and product.store_id=$2::uuid and product.status='active' and product.customizable
            and product.brand_rights_current and product.ip_rights_current and store.status='active'
            and store.qualification_expires_at>clock_timestamp() ${productPolicyAuthorityPredicate}`, [row.product_id, row.store_id])).rows[0];
        if (!catalog) throw designerError("REFERENCE_UNAVAILABLE", 409);
        if (!row.previous_task) {
          const captured = row.reference_catalog;
          if (!captured || !captured.address || captured.productId !== catalog.id || captured.storeId !== catalog.store_id) {
            throw designerError("REFERENCE_UNAVAILABLE", 409);
          }
          let addressMatched = captured.address === catalog.cover_url;
          if (!addressMatched && captured.variantId) {
            const variant = (await database.query<{ image_url: string | null }>(
              "select image_url from product_variants where id=$1::uuid and product_id=$2::uuid",
              [captured.variantId, catalog.id],
            )).rows[0];
            addressMatched = Boolean(variant?.image_url && variant.image_url === captured.address);
          }
          if (!addressMatched) throw designerError("REFERENCE_UNAVAILABLE", 409);
          product = { kind: "catalog", productId: catalog.id, storeId: catalog.store_id, address: captured.address };
        }
      }
      if (row.previous_task) {
        const previous = (await database.query<{ generation_id: string }>(`
          select s.generation_id from ai_confirmed_design_sources s join ai_designer_generations d on d.id=$1::uuid
          where s.task_id=$2::uuid and s.user_id=$3::uuid and s.project_id=d.session_id`, [generationId, row.previous_task, owner])).rows[0];
        if (!previous) throw designerError("REFERENCE_UNAVAILABLE", 409);
        // A revoked prior design is not silently replaced with a different template.
        return { kind: "design", record: await results.authorize(owner, previous.generation_id) };
      }
      return product;
    },
    async save(hash, grant) {
      if (worker) {
        await database.query("select ido_agent_execution.issue_designer_reference($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13)",
          [...agentExecutionLease(grant.owner,grant.generationId),hash,JSON.stringify(grant.source),grant.sha256,
            grant.contentType,grant.byteLength,grant.expiresAt,grant.urlPrefix]);
        return;
      }
      await database.query(`insert into ai_designer_reference_grants(token_sha256,owner_id,generation_id,source_json,sha256,content_type,byte_length,expires_at,url_prefix)
        values($1,$2::uuid,$3::uuid,$4::jsonb,$5,$6,$7,$8::timestamptz,$9)`, [hash, grant.owner, grant.generationId,
        JSON.stringify(grant.source), grant.sha256, grant.contentType, grant.byteLength, grant.expiresAt, grant.urlPrefix]);
    },
    async find(hash) {
      if (isolated) return currentGrant(hash);
      const row = (await database.query<{ owner_id: string; generation_id: string; source_json: DesignerReferenceSource;
        sha256: string; content_type: DesignerReferenceGrant["contentType"]; byte_length: number; expires_at: Date; url_prefix: string }>(`
        select * from ai_designer_reference_grants where token_sha256=$1 and expires_at>clock_timestamp()`, [hash])).rows[0];
      return row ? { owner: row.owner_id, generationId: row.generation_id, source: row.source_json, sha256: row.sha256,
        contentType: row.content_type, byteLength: row.byte_length, expiresAt: row.expires_at.toISOString(), urlPrefix: row.url_prefix } : null;
    },
    async prune() {
      if(isAgentSchedulerDatabase(database))return pruneSchedulerGrants(database,"designer");
      return (await database.query(`delete from ai_designer_reference_grants where token_sha256 in
        (select token_sha256 from ai_designer_reference_grants where expires_at<=clock_timestamp() limit 1000) returning token_sha256`)).rows.length;
    },
  };
}
