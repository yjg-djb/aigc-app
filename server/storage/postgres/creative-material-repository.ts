import { agentExecutionLease } from "../../candidates/agent-execution-lease.ts";
import { isAgentSchedulerDatabase, isIsolatedAgentDatabase } from "../../candidates/agent-scheduler-binding.ts";
import { createPostgresPrivateResultRepository } from "./ai-private-result-repository.ts";
import { savedWorkReadTable } from "./saved-work-retention-schema.ts";
import { randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { contentFingerprint } from "../../context/content-community.ts";
import { materialError, materialKey, type Material, type RevokedMaterial, type MaterialInput, type MaterialRepository } from "../../context/creative-material.ts";

type Row = { id: string; owner_id: string; name: string; content_type: Material["contentType"]; byte_length: number; md5: string; object_key: string; public_url: string; state: Material["state"]; sha256: string | null };
const view = (r: Row): Material => ({ id: r.id, ownerId: r.owner_id, name: r.name, contentType: r.content_type, byteLength: r.byte_length, md5: r.md5, objectKey: r.object_key, publicUrl: r.public_url, state: r.state, sha256: r.sha256 });
export async function requireMaterialAccess(tx: QueryExecutor, owner: string, id: string): Promise<Material> {
  const row = (await tx.query<Row>(`select m.* from creative_materials m join profiles p on p.id=$1::uuid and p.account_status='active'
    where m.id=$2::uuid and m.state='ready' and (m.owner_id=$1::uuid or exists(select 1 from platform_ip_materials ip
      where ip.material_id=m.id and ip.enabled and ip.rights_expires_at>clock_timestamp()))`, [owner,id])).rows[0];
  if (!row) throw materialError("NOT_AVAILABLE", 404); return view(row);
}
export function createMaterialRepository(db: Database, publicBase = ""): MaterialRepository {
  const consumerWeb = isIsolatedAgentDatabase(db) && !isAgentSchedulerDatabase(db);
  async function webQuery<T>(owner: string,sql: string,params: readonly (string|number)[]) {
    return db.run(async tx=>{
      await tx.query("select set_config('app.account_id',$1,true)",[owner]);
      return (await tx.query<{value:T|null}>(sql,params)).rows[0]?.value;
    });
  }
  async function authorized(owner: string,id: string) {
    if(!isIsolatedAgentDatabase(db)) return requireMaterialAccess(db,owner,id);
    const row=isAgentSchedulerDatabase(db)
      ? (await db.query<{value:Row|null}>("select ido_material_preview.job_asset($1,$2,$3,$4,$5,$6,$7) value",[...agentExecutionLease(owner),id])).rows[0]?.value
      : await webQuery<Row>(owner,"select ido_material_preview.owner_asset($1) value",[id]);
    if(!row) throw materialError("NOT_AVAILABLE",404);
    return view(row);
  }
  async function owned(owner: string, id: string) {
    if(isAgentSchedulerDatabase(db))return authorized(owner,id);
    const row = isIsolatedAgentDatabase(db) && !isAgentSchedulerDatabase(db)
      ? await db.run(async tx => {
        await tx.query("select set_config('app.account_id',$1,true)", [owner]);
        return (await tx.query<Row>("select * from ido_agent_runtime.owned_material($1)", [id])).rows[0];
      })
      : (await db.query<Row>(`select m.* from creative_materials m join profiles p on p.id=m.owner_id
      where m.id=$1::uuid and m.owner_id=$2::uuid and p.account_status='active'`, [id,owner])).rows[0];
    if (!row || row.state === "revoked") throw materialError("NOT_AVAILABLE",404); return view(row);
  }
  return {
    async works(owner: string) {
      if (consumerWeb) return (await webQuery<{id:string;title:string}[]>(owner,
        "select coalesce(jsonb_agg(to_jsonb(w) order by w.id desc),'[]') value from ido_material_preview.confirmed_works() w", []))!;
      const rows=await db.query<{id:string;title:string}>(`select distinct s.generation_id id,coalesce(d.snapshot->'template'->>'title','我的作品') title
        from ai_design_confirmations c join ai_confirmed_design_sources s on s.generation_id=c.generation_id and s.user_id=c.user_id
        join ${await savedWorkReadTable(db)} r on r.generation_id=s.generation_id and r.user_id=s.user_id
        left join ai_designer_generations d on d.id=s.generation_id
        join profiles p on p.id=s.user_id and p.account_status='active'
        where s.user_id=$1::uuid and r.state='active' and r.expires_at>clock_timestamp() order by s.generation_id desc limit 100`,[owner]);
      return rows.rows;
    },
    async authorizeWork(owner: string,id: string) {
      const confirmed = consumerWeb
        ? await webQuery<boolean>(owner,"select exists(select from ido_designer_web.phone_draft_confirmations where generation_id=$1) value",[id])
        : (await db.query("select id from ai_design_confirmations where generation_id=$1::uuid and user_id=$2::uuid limit 1",[id,owner])).rows.length > 0;
      if (!confirmed) throw materialError("WORK_NOT_FOUND",404);
      return createPostgresPrivateResultRepository(db).authorize(owner,id);
    },
    owned, access: authorized,
    async reserve(owner: string,input: MaterialInput,key: string) {
      if(consumerWeb){
        try{
          const row=await webQuery<Row>(owner,"select ido_material_preview.reserve_upload($1,$2,$3,$4,$5,$6) value",
            [key,input.name,input.contentType,input.byteLength,input.md5,contentFingerprint(input)]);
          if(!row)throw materialError("NOT_AVAILABLE",404);
          return view(row);
        }catch(error){
          const code=(error as {code?:string}).code;
          if(code==="P4781")throw materialError("ACCOUNT_UNAVAILABLE",403);
          if(code==="P4782")throw materialError("INPUT_INVALID",400);
          if(code==="P4783")throw materialError("REQUEST_CONFLICT");
          if(code==="P4784")throw materialError("DAILY_LIMIT",429);
          throw error;
        }
      }
      return db.run(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`material-owner:${owner}`]);
        if (!(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share",[owner])).rows.length) throw materialError("ACCOUNT_UNAVAILABLE",403);
        const old = (await tx.query<Row & { fingerprint: string }>("select * from creative_materials where owner_id=$1::uuid and idempotency_key=$2::uuid",[owner,key])).rows[0];
        const fingerprint = contentFingerprint(input);
        if (old) { if (old.fingerprint !== fingerprint || old.state === "revoked") throw materialError("REQUEST_CONFLICT"); return view(old); }
        const quota = (await tx.query<{ count: string; bytes: string }>("select count(*) count,coalesce(sum(byte_length),0) bytes from creative_materials where owner_id=$1::uuid and created_at>clock_timestamp()-interval '1 day'",[owner])).rows[0]!;
        if (Number(quota.count) >= 40 || Number(quota.bytes) + input.byteLength > 200*1024*1024) throw materialError("DAILY_LIMIT",429);
        const id = randomUUID(), objectKey = materialKey(owner,id,input.contentType);
        const row = (await tx.query<Row>(`insert into creative_materials(id,owner_id,name,content_type,byte_length,md5,object_key,idempotency_key,fingerprint,public_url)
          values($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8::uuid,$9,$10) returning *`,[id,owner,input.name,input.contentType,input.byteLength,input.md5,objectKey,key,fingerprint,`${publicBase}/api/ai/materials/${id}/public`])).rows[0]!;
        return view(row);
      });
    },
    async ready(owner: string,id: string,sha: string) {
      if(consumerWeb){
        const row=await webQuery<Row>(owner,"select ido_material_preview.finish_upload($1,$2) value",[id,sha]);
        if(!row)throw materialError("COMPLETION_CONFLICT");
        return view(row);
      }
      const rows = await db.query(`update creative_materials set state='ready',sha256=$3 where id=$1::uuid and owner_id=$2::uuid
        and (state='reserved' or state='ready' and sha256=$3) and exists(select 1 from profiles where id=$2::uuid and account_status='active') returning id`, [id,owner,sha]);
      if (!rows.rows.length) throw materialError("COMPLETION_CONFLICT"); return owned(owner,id);
    },
    async listIp(owner: string) {
      if (consumerWeb) return (await webQuery<{id:string;title:string;category:string}[]>(owner,
        "select coalesce(jsonb_agg(to_jsonb(ip) order by ip.title,ip.id),'[]') value from ido_material_preview.licensed_catalog() ip", []))!;
      const rows = await db.query<{ id: string; title: string; category: string }>(`select m.id,ip.title,ip.category from platform_ip_materials ip
        join creative_materials m on m.id=ip.material_id and m.state='ready' join profiles p on p.id=$1::uuid and p.account_status='active'
        where ip.enabled and ip.rights_expires_at>clock_timestamp() order by ip.title,m.id limit 100`,[owner]);
      return rows.rows;
    },
    async isPublic(id: string,publicUrl: string) {
      if (consumerWeb) {
        const row=(await db.query<{value:Row|null}>("select ido_material_preview.public_asset($1,$2) value",[id,publicUrl])).rows[0]?.value;
        if (!row) throw materialError("NOT_AVAILABLE",404);
        return view(row);
      }
      // Public while it is a published cover/video, or while it is its own owner's current avatar (an image only).
      const row = (await db.query<Row>(`select m.* from creative_materials m where m.id=$1::uuid and m.state='ready' and (exists(
        select 1 from creation_assets a join creation_projects c on c.id=a.project_id
        where a.url=$2 and c.publication_status='published' and c.visibility='public' and c.moderation_status='active' and exists(select 1 from profiles p where p.id=c.user_id and p.account_status='active') and (c.cover_asset_ref=$2 or c.video_asset_ref=$2))
        or (m.content_type like 'image/%' and exists(select 1 from profiles owner where owner.id=m.owner_id and owner.avatar_url=$2 and owner.account_status='active')))`,[id,publicUrl])).rows[0];
      if (!row) throw materialError("NOT_AVAILABLE",404); return view(row);
    },
    ...(isAgentSchedulerDatabase(db) ? {
      async purgeNextDeletedMaterial(remove: (material: RevokedMaterial) => Promise<void>) {
        return db.run(async tx => {
          const {rows} = await tx.query<Pick<Row, "id" | "owner_id" | "content_type" | "object_key">>(
            "select * from ido_agent_jobs.next_revoked_material()");
          const item=rows[0];
          if (!item) return false;
          const key=[item.id,item.owner_id,item.object_key];
          // A concurrent catalogue adoption must lose the row lock or finish before this fresh snapshot.
          if (!(await tx.query<{ok:boolean}>("select ido_agent_jobs.revoked_material_removable($1,$2,$3) ok",key)).rows[0]?.ok) return false;
          const material={id:item.id,ownerId:item.owner_id,contentType:item.content_type,objectKey:item.object_key,state:"revoked" as const};
          if (material.objectKey!==materialKey(material.ownerId,material.id,material.contentType)) throw materialError("STORAGE_INVALID",500);
          await remove(material);
          if (!(await tx.query<{ok:boolean}>("select ido_agent_jobs.forget_revoked_material($1,$2,$3) ok",key)).rows[0]?.ok) throw materialError("NOT_AVAILABLE",409);
          return true;
        });
      },
    } : {}),
    async deletedOwnerMaterials(limit: number) {
      const rows = await db.query<Row>(`select m.* from creative_materials m join profiles p on p.id=m.owner_id
        where p.account_status='deleted' and m.state='revoked' and not exists(select 1 from platform_ip_materials ip where ip.material_id=m.id)
        order by m.id limit $1`, [Math.max(1, Math.min(100, Math.trunc(limit)))]);
      return rows.rows.map(view);
    },
    async forget(material: Material) {
      await db.run(async tx => {
        await tx.query("delete from creative_material_previews where material_id=$1::uuid", [material.id]);
        const removed = await tx.query(`delete from creative_materials m using profiles p where m.id=$1::uuid and m.object_key=$2 and m.state='revoked'
          and p.id=m.owner_id and p.account_status='deleted'`, [material.id, material.objectKey]);
        if (removed.rowCount !== 1) throw materialError("NOT_AVAILABLE", 409);
      });
    },
    async prune() {
      if (isAgentSchedulerDatabase(db)) {
        await db.query("select ido_agent_jobs.prune_previews()");
        return;
      }
      await db.query("delete from creative_material_previews where token_sha256 in (select token_sha256 from creative_material_previews where expires_at<clock_timestamp() order by expires_at limit 500)");
    },
    async issuePreview(owner: string,id: string,hash: string) {
      let expires:Date|undefined|null;
      if(isAgentSchedulerDatabase(db)){
        expires=(await db.query<{value:Date|null}>("select ido_material_preview.issue_job($1,$2,$3,$4,$5,$6,$7,$8) value",[...agentExecutionLease(owner),id,hash])).rows[0]?.value;
      }else if(isIsolatedAgentDatabase(db)){
        expires=await webQuery<Date>(owner,"select ido_material_preview.issue_owner($1,$2) value",[id,hash]);
      }else{
        await requireMaterialAccess(db,owner,id);
        expires=(await db.query<{expires_at:Date}>("insert into creative_material_previews(token_sha256,owner_id,material_id,expires_at) values($1,$2::uuid,$3::uuid,date_trunc('milliseconds',clock_timestamp()+interval '5 minutes')) returning expires_at",[hash,owner,id])).rows[0]?.expires_at;
      }
      if(!expires)throw materialError("NOT_AVAILABLE",404);
      return new Date(expires).toISOString();
    },
    async readPreview(hash: string) {
      if(isIsolatedAgentDatabase(db)){
        const row=(await db.query<{value:Row|null}>("select ido_material_preview.read_token($1) value",[hash])).rows[0]?.value;
        if(!row)throw materialError("PREVIEW_EXPIRED",404);
        return view(row);
      }
      const row = (await db.query<{owner_id:string;material_id:string}>("select owner_id,material_id from creative_material_previews where token_sha256=$1 and expires_at>clock_timestamp()",[hash])).rows[0];
      if (!row) throw materialError("PREVIEW_EXPIRED",404); return requireMaterialAccess(db,row.owner_id,row.material_id);
    },
  };
}
