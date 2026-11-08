import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Reuse the already-owned, expiring source-grant table; preserve the old clothing branch verbatim.
const sql = `
do $$ declare definition text; prior text:=$needle$ item.user_id:=g.owner_id; item.source:=g.source; item.source_id:=g.source_id;$needle$; begin
 definition:=pg_get_functiondef('try_on_source_grant_authorized(ai_try_on_source_grants)'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'AI_VEHICLE_PRIOR_GRANT_GUARD_REQUIRED'; end if;
 execute replace(definition,prior,$replacement$
 if snap ? 'productKey' and not(snap ? 'slot') then
  if g.source='work' and (snap->'asset'->'record'->>'sha256' is distinct from g.sha256
   or snap->'asset'->'record'->>'contentType' is distinct from g.content_type
   or (snap->'asset'->'record'->>'expiresAt')::timestamptz<g.expires_at) then return false; end if;
  return vehicle_product_source_authorized(g.owner_id,jsonb_build_object('item',jsonb_build_object('source',g.source,'id',g.source_id::text)),g.snapshot_json);
 end if;
 item.user_id:=g.owner_id; item.source:=g.source; item.source_id:=g.source_id;$replacement$);
end $$;
`;
export const vehicleProductGrantsCandidate: PostgresMigration = Object.freeze({
  id: "0146_vehicle_product_grants_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
