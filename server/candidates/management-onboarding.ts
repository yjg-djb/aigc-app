import {createHash} from "node:crypto";
import type {Database} from "../core/database.ts";
import {managementAccountError} from "../context/management-account.ts";
import type {StoreOnboardingRepository} from "../context/store-onboarding.ts";
import {lockIdentityProfileKeys} from "../storage/postgres/identity-profile-sync.ts";

type ApplicationResult={outcome:string;state:unknown};
function state(row:ApplicationResult|undefined) {
  if(row?.outcome==="ok")return row.state;
  if(row?.outcome==="bound")throw managementAccountError("此账号已绑定店铺，无需再次申请。",409);
  if(row?.outcome==="changed")throw managementAccountError("申请状态或本次提交内容已变化，请刷新后再提交。",409);
  if(row?.outcome==="pending")throw managementAccountError("此申请正在审核或已开通，不能重复提交。",409);
  throw managementAccountError("此店铺账号不可用，请联系平台处理。");
}
export function onboardingRepository(db:Database):StoreOnboardingRepository {
  return {
    async read(){return state((await db.query<ApplicationResult>("select * from ido_management_ops.onboarding()")).rows[0]);},
    submit(p,input,revision,key){return db.run(async tx=>{
      await lockIdentityProfileKeys(tx,p);
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",["store-onboarding:"+p.accountId]);
      const fingerprint=createHash("sha256").update(JSON.stringify({input,revision})).digest("hex");
      try {
        return state((await tx.query<ApplicationResult>(
          "select * from ido_management_ops.submit_application($1,$2::jsonb,$3,$4,$5)",[p.displayName,input,revision,key,fingerprint])).rows[0]);
      } catch (error) {
        if ((error as { code?: string })?.code === "P4243") {
          throw Object.assign(managementAccountError("所选营业执照文件不存在或无权使用，请重新上传。", 404), { code: "TRUST_FILE_NOT_FOUND" });
        }
        throw error;
      }
    });},
  };
}
