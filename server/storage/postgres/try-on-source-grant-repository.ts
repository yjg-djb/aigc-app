import {issueSpecialistGrant,readSpecialistGrant} from "./specialist-source-grants.ts";
import {isAgentSchedulerDatabase,isIsolatedAgentDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {pruneSchedulerGrants} from "./agent-scheduler-asset-cleanup.ts";
import type { Database } from "../../core/database.ts";
import { captureTryOnSourceGrant, tryOnSourceGrantError, type TryOnSourceGrant, type TryOnSourceGrantRepository } from "../../context/try-on-source-grant.ts";

export function createPostgresTryOnSourceGrantRepository(database: Database, mode: "try_on" | "vehicle_product_v1" = "try_on"): TryOnSourceGrantRepository {
  return {
    async create(input) {
      const value = captureTryOnSourceGrant(input);
      if(isIsolatedAgentDatabase(database))return issueSpecialistGrant(database,mode,value);
      await database.run(async tx => {
        if (!(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [value.ownerId])).rows.length)
          throw tryOnSourceGrantError();
        await tx.query(`insert into ai_try_on_source_grants(token_sha256,owner_id,source,source_id,snapshot_json,sha256,content_type,expires_at)
          values($1,$2::uuid,$3,$4::uuid,$5,$6,$7,$8::timestamptz)`,
        [value.tokenSha256, value.ownerId, value.source, value.sourceId, value.snapshotJson, value.sha256, value.contentType, value.expiresAt]);
      });
    },
    async authorize(tokenSha256) {
      if (typeof tokenSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(tokenSha256)) throw tryOnSourceGrantError();
      if(isIsolatedAgentDatabase(database))return readSpecialistGrant(database,mode,tokenSha256);
      const row = (await database.query<{ token_sha256: string; owner_id: string; source: TryOnSourceGrant["source"]; source_id: string;
        snapshot_json: string; sha256: string; content_type: TryOnSourceGrant["contentType"]; expires_at: Date | string }>(
        "select g.* from ai_try_on_source_grants g where token_sha256=$1 and try_on_source_grant_authorized(g)", [tokenSha256])).rows[0];
      if (!row) throw tryOnSourceGrantError();
      return captureTryOnSourceGrant({ tokenSha256: row.token_sha256, ownerId: row.owner_id, source: row.source, sourceId: row.source_id,
        snapshotJson: row.snapshot_json, sha256: row.sha256, contentType: row.content_type, expiresAt: new Date(row.expires_at).toISOString() });
    },
    async pruneExpired() {
      if(isAgentSchedulerDatabase(database))return pruneSchedulerGrants(database,"tryon");
      const result = await database.query(`with expired as (
        select token_sha256 from ai_try_on_source_grants where expires_at<=clock_timestamp()
        order by expires_at,token_sha256 for update skip locked limit 1000)
        delete from ai_try_on_source_grants g using expired e where g.token_sha256=e.token_sha256 and g.expires_at<=clock_timestamp()`);
      return result.rowCount;
    },
  };
}
