import { createPostgresPrivateResultRepository } from "./ai-private-result-repository.ts";
import { savedWorkReadTable } from "./saved-work-retention-schema.ts";
import { randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { contentFingerprint } from "../../context/content-community.ts";
import { assertPrivateStorageIdentity, requirePrivateStorageIdentity } from "../../context/ai-private-storage-identity.ts";
import { materialError, materialKey, type Material, type MaterialInput, type MaterialRepository } from "../../context/creative-material.ts";

type Row = { id: string; owner_id: string; name: string; content_type: Material["contentType"]; byte_length: number; md5: string; object_key: string; public_url: string; state: Material["state"]; sha256: string | null };
async function bound(tx: QueryExecutor, r: Row): Promise<Material> {
  const binding=(await tx.query<{ storage_identity: string }>("select storage_identity from material_storage.bindings where material_id=$1::uuid and owner_id=$2::uuid",[r.id,r.owner_id])).rows[0];
  if(!binding) throw materialError("STORAGE_BINDING_REQUIRED",503);
  return { id:r.id,ownerId:r.owner_id,name:r.name,contentType:r.content_type,byteLength:r.byte_length,md5:r.md5,objectKey:r.object_key,publicUrl:r.public_url,state:r.state,sha256:r.sha256,storageIdentity:requirePrivateStorageIdentity(binding.storage_identity) };
}
export async function requireMaterialAccess(tx: QueryExecutor, owner: string, id: string): Promise<Material> {
  const row = (await tx.query<Row>(`select m.* from creative_materials m join profiles p on p.id=$1::uuid and p.account_status='active'
    where m.id=$2::uuid and m.state='ready' and (m.owner_id=$1::uuid or exists(select 1 from platform_ip_materials ip
      where ip.material_id=m.id and ip.enabled and ip.rights_expires_at>clock_timestamp()))`, [owner,id])).rows[0];
  if (!row) throw materialError("NOT_AVAILABLE", 404); return bound(tx,row);
}
export function createMaterialRepository(db: Database, publicBase = ""): MaterialRepository {
  async function owned(owner: string, id: string) {
    const row = (await db.query<Row>(`select m.* from creative_materials m join profiles p on p.id=m.owner_id
      where m.id=$1::uuid and m.owner_id=$2::uuid and p.account_status='active'`, [id,owner])).rows[0];
    if (!row || row.state === "revoked") throw materialError("NOT_AVAILABLE",404); return bound(db,row);
  }
  return {
    async works(owner: string) {
      const rows=await db.query<{id:string;title:string}>(`select distinct s.generation_id id,coalesce(d.snapshot->'template'->>'title','我的作品') title
        from ai_design_confirmations c join ai_confirmed_design_sources s on s.generation_id=c.generation_id and s.user_id=c.user_id
        join ${await savedWorkReadTable(db)} r on r.generation_id=s.generation_id and r.user_id=s.user_id
        left join ai_designer_generations d on d.id=s.generation_id
        join profiles p on p.id=s.user_id and p.account_status='active'
        where s.user_id=$1::uuid and r.state='active' and r.expires_at>clock_timestamp() order by s.generation_id desc limit 100`,[owner]);
      return rows.rows;
    },
    async authorizeWork(owner: string,id: string) {
      if (!(await db.query("select id from ai_design_confirmations where generation_id=$1::uuid and user_id=$2::uuid limit 1",[id,owner])).rows.length) throw materialError("WORK_NOT_FOUND",404);
      return createPostgresPrivateResultRepository(db).authorize(owner,id);
    },
    owned, access: (owner: string,id: string) => requireMaterialAccess(db,owner,id),
    async reserve(owner: string,input: MaterialInput,key: string,storageIdentity: string) {
      const destination=requirePrivateStorageIdentity(storageIdentity);
      if(!destination.startsWith("oss-v1:")) throw materialError("STORAGE_INVALID",500);
      return db.run(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`material-owner:${owner}`]);
        if (!(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share",[owner])).rows.length) throw materialError("ACCOUNT_UNAVAILABLE",403);
        const old = (await tx.query<Row & { fingerprint: string }>("select * from creative_materials where owner_id=$1::uuid and idempotency_key=$2::uuid",[owner,key])).rows[0];
        const fingerprint = contentFingerprint(input);
        if (old) { if (old.fingerprint !== fingerprint || old.state === "revoked") throw materialError("REQUEST_CONFLICT"); const result=await bound(tx,old);assertPrivateStorageIdentity(result.storageIdentity,destination);return result; }
        const quota = (await tx.query<{ count: string; bytes: string }>("select count(*) count,coalesce(sum(byte_length),0) bytes from creative_materials where owner_id=$1::uuid and created_at>clock_timestamp()-interval '1 day'",[owner])).rows[0]!;
        if (Number(quota.count) >= 40 || Number(quota.bytes) + input.byteLength > 200*1024*1024) throw materialError("DAILY_LIMIT",429);
        const id = randomUUID(), objectKey = materialKey(owner,id,input.contentType);
        const row = (await tx.query<Row>(`insert into creative_materials(id,owner_id,name,content_type,byte_length,md5,object_key,idempotency_key,fingerprint,public_url)
          values($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8::uuid,$9,$10) returning *`,[id,owner,input.name,input.contentType,input.byteLength,input.md5,objectKey,key,fingerprint,`${publicBase}/api/ai/materials/${id}/public`])).rows[0]!;
        await tx.query(`insert into material_storage.bindings(material_id,owner_id,storage_identity,source_sha256,origin)
          select id,owner_id,$2,material_storage.source_hash(creative_materials),'new_upload' from creative_materials where id=$1::uuid`,[id,destination]);
        return bound(tx,row);
      });
    },
    async ready(owner: string,id: string,sha: string) {
      const rows = await db.query(`update creative_materials set state='ready',sha256=$3 where id=$1::uuid and owner_id=$2::uuid
        and (state='reserved' or state='ready' and sha256=$3) and exists(select 1 from profiles where id=$2::uuid and account_status='active') returning id`, [id,owner,sha]);
      if (!rows.rows.length) throw materialError("COMPLETION_CONFLICT"); return owned(owner,id);
    },
    async listIp(owner: string) {
      const rows = await db.query<{ id: string; title: string; category: string }>(`select m.id,ip.title,ip.category from platform_ip_materials ip
        join creative_materials m on m.id=ip.material_id and m.state='ready' join profiles p on p.id=$1::uuid and p.account_status='active'
        where ip.enabled and ip.rights_expires_at>clock_timestamp() order by ip.title,m.id limit 100`,[owner]);
      return rows.rows;
    },
    async isPublic(id: string,publicUrl: string) {
      // Public while it is a published cover/video, or while it is its own owner's current avatar (an image only).
      const row = (await db.query<Row>(`select m.* from creative_materials m where m.id=$1::uuid and m.state='ready' and (exists(
        select 1 from creation_assets a join creation_projects c on c.id=a.project_id
        where a.url=$2 and c.publication_status='published' and c.visibility='public' and c.moderation_status='active' and exists(select 1 from profiles p where p.id=c.user_id and p.account_status='active') and (c.cover_asset_ref=$2 or c.video_asset_ref=$2))
        or (m.content_type like 'image/%' and exists(select 1 from profiles owner where owner.id=m.owner_id and owner.avatar_url=$2 and owner.account_status='active')))`,[id,publicUrl])).rows[0];
      if (!row) throw materialError("NOT_AVAILABLE",404); return bound(db,row);
    },
    async prune() {
      await db.query("delete from creative_material_previews where token_sha256 in (select token_sha256 from creative_material_previews where expires_at<clock_timestamp() order by expires_at limit 500)");
    },
    async issuePreview(owner: string,id: string,hash: string) {
      await requireMaterialAccess(db,owner,id);
      await db.query("insert into creative_material_previews(token_sha256,owner_id,material_id,expires_at) values($1,$2::uuid,$3::uuid,clock_timestamp()+interval '5 minutes')",[hash,owner,id]);
    },
    async readPreview(hash: string) {
      const row = (await db.query<{owner_id:string;material_id:string}>("select owner_id,material_id from creative_material_previews where token_sha256=$1 and expires_at>clock_timestamp()",[hash])).rows[0];
      if (!row) throw materialError("PREVIEW_EXPIRED",404); return requireMaterialAccess(db,row.owner_id,row.material_id);
    },
  };
}
