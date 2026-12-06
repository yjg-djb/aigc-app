import type {Database} from "../../core/database.ts";
import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {captureTryOnSourceGrant,tryOnSourceGrantError,type TryOnSourceGrant} from "../../context/try-on-source-grant.ts";

export type SpecialistMediaMode = "try_on" | "wearable_v1" | "vehicle_product_v1";

export async function issueSpecialistGrant(db:Database,mode:SpecialistMediaMode,grant:TryOnSourceGrant) {
  if (!isAgentSchedulerDatabase(db)) throw tryOnSourceGrantError();
  const lease=agentExecutionLease(grant.ownerId);
  await db.query("select ido_agent_runtime.issue_specialist_grant($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",[
    ...lease,mode,grant.tokenSha256,grant.source,grant.sourceId,grant.snapshotJson,grant.sha256,grant.contentType,grant.expiresAt,
  ]);
}

type GrantRow = {
  token_sha256:string; owner_id:string; source:TryOnSourceGrant["source"]; source_id:string;
  snapshot_json:string; sha256:string; content_type:TryOnSourceGrant["contentType"]; expires_at:Date|string;
};

export async function readSpecialistGrant(db:Database,mode:SpecialistMediaMode,tokenDigest:string):Promise<TryOnSourceGrant> {
  const entry=(await db.query<GrantRow>("select * from ido_agent_runtime.read_specialist_grant($1,$2)",[mode,tokenDigest])).rows[0];
  if (!entry) throw tryOnSourceGrantError();
  return captureTryOnSourceGrant({tokenSha256:entry.token_sha256,ownerId:entry.owner_id,source:entry.source,sourceId:entry.source_id,
    snapshotJson:entry.snapshot_json,sha256:entry.sha256,contentType:entry.content_type,expiresAt:new Date(entry.expires_at).toISOString()});
}
