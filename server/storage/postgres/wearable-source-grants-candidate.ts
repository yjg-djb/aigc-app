import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

const sql = `
create table ai_wearable_source_grants (
 token_sha256 text primary key check(token_sha256 ~ '^[a-f0-9]{64}$'),
 owner_id uuid not null references profiles(id) on delete restrict,
 source text not null check(source in ('work','favorite','cart')), source_id uuid not null,
 snapshot_json text not null check(octet_length(snapshot_json)<=524288 and jsonb_typeof(snapshot_json::jsonb)='object'),
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 content_type text not null check(content_type in ('image/png','image/jpeg','image/webp')),
 created_at timestamptz not null default clock_timestamp(), expires_at timestamptz not null,
 check((snapshot_json::jsonb->>'source'=source and snapshot_json::jsonb->>'id'=source_id::text) is true)
);
create function wearable_source_grant_authorized(g ai_wearable_source_grants) returns boolean language plpgsql stable as $$
declare snap jsonb:=g.snapshot_json::jsonb; item ai_wearable_items;
begin
 if g.expires_at<=clock_timestamp() then return false; end if;
 item.user_id:=g.owner_id; item.source:=g.source; item.source_id:=g.source_id;
 item.slot:=snap->>'slot'; item.garment_key:=(snap->>'garmentKey')::uuid; item.snapshot_json:=g.snapshot_json;
 if item.slot is null or item.slot not in ('top','bottom','outerwear','one_piece','outerwear_bottom','hand','ear','neck')
  or item.garment_key is null then return false; end if;
 if g.source='work' and (snap->'asset'->'record'->>'sha256' is distinct from g.sha256
  or snap->'asset'->'record'->>'contentType' is distinct from g.content_type
  or (snap->'asset'->'record'->>'expiresAt')::timestamptz<g.expires_at) then return false; end if;
 return wearable_item_authorized(item);
end $$;
create function guard_wearable_source_grant() returns trigger language plpgsql as $$
begin
 if TG_OP='DELETE' and OLD.expires_at<=clock_timestamp() then return OLD; end if;
 if TG_OP<>'INSERT' then raise exception 'AI_WEARABLE_SOURCE_GRANT_IMMUTABLE'; end if;
 NEW.created_at:=clock_timestamp();
 if NEW.expires_at>NEW.created_at+interval '1 hour' or not wearable_source_grant_authorized(NEW)
  then raise exception 'AI_WEARABLE_SOURCE_MEDIA_UNAVAILABLE'; end if;
 return NEW;
end $$;
create trigger wearable_source_grant_guard before insert or update or delete on ai_wearable_source_grants
 for each row execute function guard_wearable_source_grant();
create index wearable_source_grants_expiry on ai_wearable_source_grants(expires_at);
`;
export const wearableSourceGrantsCandidate: PostgresMigration = Object.freeze({
  id: "0142_wearable_source_grants_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
