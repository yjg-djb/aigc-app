import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { lockIdentityProfileKeys } from "./identity-profile-sync.ts";
import { managementAccountId, managementAccountError, type ManagementAccountRepository } from "../../context/management-account.ts";
type Row = Record<string, unknown>;
const view = (row: Row): Row => ({ ...row, version: Number(row.version) });
async function intent(tx: QueryExecutor, actor: string, key: string, body: unknown) {
  const eventKey = `management-account:${actor}:${key}`, fingerprint = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [eventKey]);
  const prior = (await tx.query<Row>("select metadata,after_state from platform_admin_audit_events where source_event_key=$1", [eventKey])).rows[0];
  if (prior && (prior.metadata as Row).fingerprint !== fingerprint) throw managementAccountError("此幂等键已用于其他账号操作",409);
  return { eventKey, fingerprint, prior: prior?.after_state };
}
async function audit(tx: QueryExecutor, actor: string, reason: string, state: Row, eventKey: string, fingerprint: string) {
  await tx.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,after_state,metadata)
    values($1,'platform.roles.manage','management_account.update','management_account',$2,$3,$4,$5::jsonb,$6::jsonb)`,
    [actor,state.id,eventKey,reason,JSON.stringify(state),JSON.stringify({fingerprint})]);
}
/** Called inside store approval's transaction; legacy consumer owners never become managers. */
export async function authorizeStoreApplicant(tx: QueryExecutor, storeId: string, ownerId: string | null, actor: string, allowed: boolean, eventKey: string) {
  if (!ownerId) return;
  const profile = (await tx.query<Row>("select * from profiles where id=$1 for update", [ownerId])).rows[0];
  if (!profile || profile.account_domain !== "store") return;
  const existing = (await tx.query<Row>("select * from management_accounts where id=$1 for update", [ownerId])).rows[0];
  if (existing?.status === "active" && existing.store_id === storeId && profile.account_status === "active") return;
  if (existing || profile.account_status !== "active") throw managementAccountError("此管理账号已停用或已绑定其他店铺，请先处理账号状态。", 409);
  if (!allowed) throw managementAccountError("请由同时具备店铺审核和管理账号授权权限的内部管理员完成开通。");
  if (ownerId !== managementAccountId("store", String(profile.identity_issuer), String(profile.identity_subject))) throw managementAccountError("店铺申请身份不一致，不能开通。");
  const row = (await tx.query<Row>(`insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name,store_id)
    values($1,'store',$2,$3,$4,$5) returning *`, [ownerId, profile.identity_issuer, profile.identity_subject, profile.display_name, storeId])).rows[0]!;
  await audit(tx, actor, "店铺入驻审核通过并开通管理权限", view(row), `${eventKey}:account`, createHash("sha256").update(JSON.stringify([ownerId, storeId])).digest("hex"));
}
export function createPostgresManagementAccountRepository(database: Database): ManagementAccountRepository {
  return {
    async assertAccess(p) {
      const row = (await database.query(`select a.id from management_accounts a join profiles p on p.id=a.id where a.id=$1 and a.account_domain=$2
        and a.identity_issuer=$3 and a.identity_subject=$4 and a.status='active' and p.account_status='active'`,[p.accountId,p.accountDomain,p.issuer,p.subject])).rows[0];
      if (!row) throw managementAccountError("管理账号未登记或已停用，请联系账号管理员");
    },
    async list(domain,cursor) {
      const rows = (await database.query(`select a.*,s.name store_name,coalesce((select jsonb_agg(jsonb_build_object('role',r.role,'status',r.status)) from platform_admin_role_assignments r where r.user_id=a.id),'[]'::jsonb) roles
        from management_accounts a left join stores s on s.id=a.store_id where a.account_domain=$1 and ($2::uuid is null or a.id<$2::uuid) order by a.id desc limit 31`,[domain,cursor])).rows;
      return {items:rows.slice(0,30).map(view),next_cursor:rows.length>30?rows[29]!.id:null};
    },
    register(actor,input) {return database.run(async tx=>{
      const receipt=await intent(tx,actor,input.key,input); if(receipt.prior)return receipt.prior;
      const id=managementAccountId(input.domain,input.issuer,input.subject);
      await lockIdentityProfileKeys(tx,{accountId:id,issuer:input.issuer,subject:input.subject});
      if(input.storeId && !(await tx.query("select id from stores where id=$1 and status='active' for share",[input.storeId])).rows.length) throw managementAccountError("只能绑定已经开通的店铺",409);
      if((await tx.query("select id from profiles where id=$1 or (identity_issuer=$2 and identity_subject=$3)",[id,input.issuer,input.subject])).rows.length)throw managementAccountError("该管理身份已经登记或存在冲突",409);
      await tx.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,$2,$3,$4,$5)",[id,input.domain,input.issuer,input.subject,input.displayName]);
      const row=(await tx.query<Row>("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name,store_id) values($1,$2,$3,$4,$5,$6) returning *",[id,input.domain,input.issuer,input.subject,input.displayName,input.storeId])).rows[0]!;
      const result=view(row);await audit(tx,actor,input.reason,result,receipt.eventKey,receipt.fingerprint); return result;
    });},
    setStatus(actor,id,status,version,reason,key) {return database.run(async tx=>{
      const receipt=await intent(tx,actor,key,{id,status,version,reason}); if(receipt.prior)return receipt.prior;
      if(actor===id)throw managementAccountError("不能从此处停用或恢复自己的管理账号",409);
      const current=(await tx.query<Row>("select * from management_accounts where id=$1 for update",[id])).rows[0];
      if(!current||Number(current.version)!==version)throw managementAccountError("管理账号版本已变化，请刷新",409);
      if((await tx.query("select 1 from platform_admin_role_assignments where user_id=$1 and role='super_admin' and status='active'",[id])).rows.length)throw managementAccountError("超级管理员账号需要专门交接，不能在此停用",409);
      const row=(await tx.query<Row>("update management_accounts set status=$2,version=version+1,updated_at=now() where id=$1 returning *",[id,status])).rows[0]!;
      const result=view(row);await audit(tx,actor,reason,result,receipt.eventKey,receipt.fingerprint);return result;
    });},
  };
}
