import {createHash} from "node:crypto";
import type {Database} from "../core/database.ts";
import {managementAccountId,managementAccountError,type ManagementAccountRepository} from "../context/management-account.ts";
import {governanceError,type PlatformGovernanceRepository} from "../context/platform-governance.ts";
import {lockIdentityProfileKeys} from "../storage/postgres/identity-profile-sync.ts";

type Result = {outcome:string; item:Record<string,unknown>};
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
function accountResult(row:Result|undefined){
  switch(row?.outcome){
    case "ok":case "replay":return row.item;
    case "self":throw managementAccountError("不能从此处停用或恢复自己的管理账号",409);
    case "protected":throw managementAccountError("超级管理员账号需要专门交接",409);
    case "store":throw managementAccountError("只能绑定已经开通的店铺",409);
    case "version":throw managementAccountError("管理账号版本已变化，请刷新",409);
    case "identity":throw managementAccountError("该管理身份已经登记或存在冲突",409);
    case "conflict":throw managementAccountError("此幂等键已用于其他账号操作",409);
    default:throw new Error("Unexpected management account result");
  }
}
export function managementDirectoryWrites(db:Database){
  const directory:Pick<ManagementAccountRepository,"register"|"setStatus">={
    register(_actor,input){
      return db.run(async tx=>{
        const id=managementAccountId(input.domain,input.issuer,input.subject);
        await lockIdentityProfileKeys(tx,{accountId:id,issuer:input.issuer,subject:input.subject});
        return accountResult((await tx.query<Result>("select * from ido_management_ops.manage_account($1,$2,$3::jsonb,$4,$5)",
          ["register",id,JSON.stringify(input),input.key,hash(input)])).rows[0]);
      });
    },
    async setStatus(_actor,id,status,version,reason,key){
      const body={id,status,version,reason};
      return accountResult((await db.query<Result>("select * from ido_management_ops.manage_account($1,$2,$3::jsonb,$4,$5)",
        ["status",id,JSON.stringify(body),key,hash(body)])).rows[0]);
    },
  };
  const roles:Pick<PlatformGovernanceRepository,"changeRole">={
    async changeRole(_actor,input,fingerprint){
      const row=(await db.query<Result>("select * from ido_management_ops.change_registered_role($1::jsonb,$2)",[JSON.stringify(input),fingerprint])).rows[0];
      switch(row?.outcome){
        case "ok":case "replay":return row.item;
        case "conflict":throw governanceError("角色操作幂等冲突",409,"PLATFORM_ROLE_IDEMPOTENCY_CONFLICT");
        case "missing":throw governanceError("目标用户不存在",404,"PLATFORM_ROLE_USER_NOT_FOUND");
        case "registration":throw governanceError("平台岗位只能授予有效的平台管理账号",403,"PLATFORM_ACCOUNT_REQUIRED");
        case "inactive":throw governanceError("不能为停用或注销中的账号分配平台角色",409,"PLATFORM_ROLE_USER_INACTIVE");
        case "last":throw governanceError("不能撤销最后一名有效超级管理员",409,"LAST_SUPER_ADMIN_REQUIRED");
        case "state":throw governanceError("角色状态已变化",409,"PLATFORM_ROLE_STATE_CONFLICT");
        default:throw new Error("Unexpected platform role result");
      }
    },
  };
  return {directory,roles};
}
