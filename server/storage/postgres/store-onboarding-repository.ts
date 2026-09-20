import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import type { IdentityPrincipal } from "../../context/account.ts";
import { assertStoreApplicant, type StoreOnboardingRepository } from "../../context/store-onboarding.ts";
import { managementAccountError } from "../../context/management-account.ts";
import { lockIdentityProfileKeys } from "./identity-profile-sync.ts";

type Row = Record<string, unknown>;
const object = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
async function check(tx: QueryExecutor, p: IdentityPrincipal) {
  assertStoreApplicant(p);
  const profile = (await tx.query<Row>("select * from profiles where id=$1 for share", [p.accountId])).rows[0];
  if (profile && (profile.account_domain !== "store" || profile.identity_issuer !== p.issuer || profile.identity_subject !== p.subject || profile.account_status !== "active")) throw managementAccountError("此店铺账号不可用，请联系平台处理。");
  const account = (await tx.query<Row>("select * from management_accounts where id=$1 for share", [p.accountId])).rows[0];
  if (account && (account.status !== "active" || account.account_domain !== "store" || account.identity_issuer !== p.issuer || account.identity_subject !== p.subject)) throw managementAccountError("此店铺管理账号已停用，请联系平台处理。");
  return account;
}
async function owned(tx: QueryExecutor, id: string) {
  return (await tx.query<Row>(`select *,to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') revision from stores where owner_id=$1 order by created_at desc limit 1 for update`, [id])).rows[0];
}
function view(row?: Row, account?: Row) {
  const { revision = null, ...store } = row ?? {};
  // Only own application details are returned; no identity subject or role directory.
  return { store: row ? store : null, revision, authorized: Boolean(account && row?.status === "active" && account.store_id === row.id) };
}
export function createPostgresStoreOnboardingRepository(database: Database): StoreOnboardingRepository {
  return {
    read(p) { return database.run(async tx => {
      assertStoreApplicant(p);
      // Approval locks the store before its owner's profile/account. Use the same order.
      const existing = await owned(tx, p.accountId);
      const account = await check(tx, p);
      if (account) {
        const row = (await tx.query<Row>(`select *,to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') revision from stores where id=$1`, [account.store_id])).rows[0];
        return view(row, account);
      }
      return view(existing);
    }); },
    submit(p, input, revision, key) { return database.run(async tx => {
      assertStoreApplicant(p);
      await lockIdentityProfileKeys(tx,p);
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`store-onboarding:${p.accountId}`]);
      if ((await tx.query("select id from profiles where identity_issuer=$1 and identity_subject=$2 and id<>$3::uuid",[p.issuer,p.subject,p.accountId])).rows.length) throw managementAccountError("此身份已关联其他账号，请联系平台处理。",409);
      const existing = await owned(tx, p.accountId);
      const account = await check(tx, p);
      if (account) throw managementAccountError("此账号已绑定店铺，无需再次申请。", 409);
      const fingerprint = createHash("sha256").update(JSON.stringify({ input, revision })).digest("hex");
      const receipt = object(object(existing?.application)._onboarding);
      if (receipt.key === key) {
        if (receipt.fingerprint !== fingerprint) throw managementAccountError("本次提交内容已变化，请刷新后重试。", 409);
        return view(existing);
      }
      if ((existing?.revision ?? null) !== revision) throw managementAccountError("申请状态已更新，请刷新后再提交。", 409);
      if (existing && !["draft", "rejected"].includes(String(existing.status))) throw managementAccountError("此申请正在审核或已开通，不能重复提交。", 409);
      // An applicant profile is not a management grant. It never receives consumer roles.
      await tx.query(`insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'store',$2,$3,$4) on conflict(id) do nothing`, [p.accountId, p.issuer, p.subject, p.displayName]);
      const application = { ...input.application, _onboarding: { key, fingerprint } };
      const values = [p.accountId, input.name, input.store_type, input.logo_url, input.description, JSON.stringify(application)];
      if (existing) await tx.query(`update stores set name=$2,store_type=$3,logo_url=$4,description=$5,application=$6::jsonb,status='pending',rejection_reason=null,submitted_at=now(),updated_at=now() where owner_id=$1`, values);
      else await tx.query(`insert into stores(id,owner_id,name,slug,store_type,logo_url,description,status,application,submitted_at) values(gen_random_uuid(),$1,$2,$7,$3,$4,$5,'pending',$6::jsonb,now())`, [...values, `store-${p.accountId}`]);
      return view(await owned(tx, p.accountId));
    }); },
  };
}
