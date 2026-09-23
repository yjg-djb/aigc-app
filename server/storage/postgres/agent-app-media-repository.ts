import type { Database } from "../../core/database.ts";
import { agentMediaSnapshot, type AgentMediaRepository, type AgentSystemModel, type AgentMediaSource } from "../../context/agent-app-media.ts";
import { captureCompanyAsset } from "../../context/agent-company-asset.ts";
import { privateResultError, privateResultId, validatePrivateResult, type PrivateResultRecord } from "../../context/ai-private-result.ts";
import { createPostgresPrivateResultRepository } from "./ai-private-result-repository.ts";

interface SourceRow {
  source_user_id: string; generation_id: string; object_key: string; sha256: string; byte_length: number;
  content_type: PrivateResultRecord["contentType"]; storage_identity: string; source_expires_at: Date | null;
  company_asset_id: string | null; rights_ref: string;
}
function sourceFromRow(row: SourceRow): AgentMediaSource {
  if (row.company_asset_id) {
    const source = captureCompanyAsset({ assetId: row.company_asset_id, userId: row.source_user_id, rightsRef: row.rights_ref,
      sha256: row.sha256, byteLength: Number(row.byte_length), contentType: row.content_type, storageIdentity: row.storage_identity,
      expiresAt: row.source_expires_at?.toISOString() ?? null, ...(row.source_expires_at === null ? { retention: "until_revoked" as const } : {}) });
    if (source.objectKey !== row.object_key) throw privateResultError(); return source;
  }
  if (!row.source_expires_at) throw privateResultError();
  return { ...validatePrivateResult({ userId: row.source_user_id, generationId: row.generation_id, sha256: row.sha256,
    byteLength: Number(row.byte_length), contentType: row.content_type, storageIdentity: row.storage_identity, expiresAt: row.source_expires_at.toISOString() }), objectKey: row.object_key };
}

export function createPostgresAgentMediaRepository(database: Database): AgentMediaRepository & {
  /** Trusted catalog owner only. Approval must cover system-wide reuse; no HTTP registration route. */
  approveModel(input: { readonly id: string; readonly title: string; readonly approvalRef: string; readonly source: PrivateResultRecord }): Promise<void>;
  revokeModel(id: string): Promise<void>;
  pruneExpiredGrants(): Promise<number>;
} {
  const results = createPostgresPrivateResultRepository(database);
  async function assertViewer(userId: string) {
    if (!(await database.query("select id from profiles where id=$1::uuid and account_status='active'", [privateResultId(userId)])).rows.length) throw privateResultError();
  }
  async function model(userId: string, modelId: string): Promise<AgentSystemModel | null> {
    const row = (await database.query<SourceRow & { id: string; title: string; source_json: string }>(
      `select m.*,r.object_key,r.sha256,r.byte_length,r.content_type,r.storage_identity,r.rights_ref,r.expires_at as source_expires_at
      from ai_agent_system_models m join profiles viewer on viewer.id=$2::uuid and viewer.account_status='active'
      join ai_agent_media_sources r on r.generation_id is not distinct from m.generation_id and r.company_asset_id is not distinct from m.company_asset_id and r.user_id=m.source_user_id
      where m.id=$1::uuid and m.state='approved'`, [privateResultId(modelId), privateResultId(userId)])).rows[0];
    if (!row) return null;
    const source = sourceFromRow(row);
    if (agentMediaSnapshot(source) !== row.source_json) throw privateResultError();
    return { id: row.id, title: row.title, source };
  }
  return {
    assertViewer, source: results.authorize, model,
    async listModels(userId, after) {
      await assertViewer(userId);
      return (await database.query<{ id: string; title: string }>(`select m.id,m.title from ai_agent_system_models m
        join ai_agent_media_sources r on r.generation_id is not distinct from m.generation_id and r.company_asset_id is not distinct from m.company_asset_id and r.user_id=m.source_user_id
        join profiles viewer on viewer.id=$2::uuid and viewer.account_status='active'
        where m.state='approved'
        and ($1::uuid is null or m.id>$1::uuid) order by m.id limit 100`, [after ? privateResultId(after) : null, privateResultId(userId)])).rows;
    },
    async saveGrant(hash, grant) {
      await database.query(`insert into ai_agent_media_grants(token_sha256,viewer_id,source_user_id,generation_id,source_json,model_id,expires_at,company_asset_id)
        values($1,$2::uuid,$3::uuid,$4::uuid,$5,$6::uuid,$7::timestamptz,$8::uuid)`,
      [hash, grant.viewerId, grant.source.userId, "generationId" in grant.source ? grant.source.generationId : null, agentMediaSnapshot(grant.source), grant.modelId, grant.expiresAt, "assetId" in grant.source ? grant.source.assetId : null]);
    },
    async authorizeGrant(hash) {
      const row = (await database.query<SourceRow & { viewer_id: string; source_json: string; model_id: string | null; expires_at: Date }>(
        `select g.*,r.object_key,r.sha256,r.byte_length,r.content_type,r.storage_identity,r.rights_ref,r.expires_at as source_expires_at
        from ai_agent_media_grants g join profiles p on p.id=g.viewer_id
        join ai_agent_media_sources r on r.generation_id is not distinct from g.generation_id and r.company_asset_id is not distinct from g.company_asset_id and r.user_id=g.source_user_id
        left join ai_agent_system_models m on m.id=g.model_id
        where g.token_sha256=$1 and g.expires_at>clock_timestamp() and p.account_status='active'
        and ((g.model_id is null and g.company_asset_id is null and g.viewer_id=g.source_user_id) or
          (m.state='approved' and m.source_user_id=g.source_user_id and m.generation_id is not distinct from g.generation_id
           and m.company_asset_id is not distinct from g.company_asset_id and m.source_json=g.source_json))`, [hash])).rows[0];
      if (!row) throw privateResultError();
      // One SQL statement is the authorization point for viewer, catalog, source and job together.
      const source = sourceFromRow(row);
      if (agentMediaSnapshot(source) !== row.source_json || (source.expiresAt !== null && row.expires_at.getTime() > Date.parse(source.expiresAt))) throw privateResultError();
      return { viewerId: row.viewer_id, source, modelId: row.model_id, expiresAt: row.expires_at.toISOString() };
    },
    async approveModel(input) {
      privateResultId(input.id);
      if (!input.title || input.title !== input.title.trim() || input.title.length > 120 || [...input.title].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
        || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(input.approvalRef)) throw privateResultError("AI_AGENT_MODEL_INPUT_INVALID", 400);
      const source = await results.authorize(input.source.userId, input.source.generationId), snapshot = agentMediaSnapshot(source);
      if (snapshot !== agentMediaSnapshot(input.source)) throw privateResultError();
      await database.query(`insert into ai_agent_system_models(id,title,approval_ref,source_user_id,generation_id,source_json,state)
        values($1::uuid,$2,$3,$4::uuid,$5::uuid,$6,'approved') on conflict(id) do nothing`,
      [input.id, input.title, input.approvalRef, source.userId, source.generationId, snapshot]);
      const row = (await database.query("select title,approval_ref,source_json,state from ai_agent_system_models where id=$1::uuid", [input.id])).rows[0];
      if (!row || row.state !== "approved" || row.title !== input.title || row.approval_ref !== input.approvalRef || row.source_json !== snapshot) throw privateResultError("AI_AGENT_MODEL_APPROVAL_CONFLICT", 409);
    },
    async revokeModel(id) { await database.query("update ai_agent_system_models set state='revoked' where id=$1::uuid and state='approved'", [privateResultId(id)]); },
    async pruneExpiredGrants() {
      return (await database.query(`delete from ai_agent_media_grants where token_sha256 in
        (select token_sha256 from ai_agent_media_grants where expires_at<=clock_timestamp() order by expires_at limit 1000)`)).rowCount;
    },
    async preflight(signal) { signal.throwIfAborted(); await database.query("select g.token_sha256 from ai_agent_media_grants g join ai_agent_system_models m on m.id=g.model_id join ai_agent_media_sources s on s.user_id=g.source_user_id limit 0"); signal.throwIfAborted(); },
  };
}
