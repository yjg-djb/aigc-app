import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";

// Apply after 0094–0101 only in the explicit candidate. Never infer legacy ownership from current config.
const sql = `
alter table ai_private_publications add column storage_identity text check(storage_identity ~ '^s3-v1:[a-f0-9]{64}$');
alter table ai_private_results add column storage_identity text check(storage_identity ~ '^s3-v1:[a-f0-9]{64}$');
alter table ai_private_cleanup_jobs add column storage_identity text check(storage_identity ~ '^s3-v1:[a-f0-9]{64}$');
create function guard_ai_private_storage_identity() returns trigger language plpgsql as $$
declare original_identity text;
begin
 if TG_OP='UPDATE' and NEW.storage_identity is distinct from OLD.storage_identity then
   raise exception 'AI_PRIVATE_STORAGE_IDENTITY_IMMUTABLE';
 end if;
 if TG_OP='INSERT' then
   if TG_TABLE_NAME='ai_private_results' then
     if NEW.object_key is null then return NEW; end if;
   end if;
   if NEW.storage_identity is null then raise exception 'AI_PRIVATE_STORAGE_IDENTITY_REQUIRED'; end if;
   if TG_TABLE_NAME<>'ai_private_publications' then
     select storage_identity into original_identity from ai_private_publications where generation_id=NEW.generation_id;
     if FOUND then
       if original_identity is null or original_identity<>NEW.storage_identity then raise exception 'AI_PRIVATE_STORAGE_IDENTITY_MISMATCH'; end if;
     elsif TG_TABLE_NAME='ai_private_cleanup_jobs' then
       select storage_identity into original_identity from ai_private_results where generation_id=NEW.generation_id;
       if original_identity is null or original_identity<>NEW.storage_identity then raise exception 'AI_PRIVATE_STORAGE_IDENTITY_MISMATCH'; end if;
     end if;
   end if;
 end if;
 return NEW;
end $$;
create trigger ai_private_publication_storage_guard before insert or update on ai_private_publications for each row execute function guard_ai_private_storage_identity();
create trigger ai_private_result_storage_guard before insert or update on ai_private_results for each row execute function guard_ai_private_storage_identity();
create trigger ai_private_cleanup_storage_guard before insert or update on ai_private_cleanup_jobs for each row execute function guard_ai_private_storage_identity();
`;
export const aiPrivateStorageIdentityCandidateMigration: PostgresMigration = Object.freeze({
  id: "0102_ai_private_storage_identity_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
