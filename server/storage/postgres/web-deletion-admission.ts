import { accountError,assertRecentAuthentication,type AccountDeletionRequest,type IdentityPrincipal } from "../../context/account.ts";
import type { QueryExecutor } from "../../core/database.ts";

const errors:Readonly<Record<string,[number,string]>>={
  ACCOUNT_IDENTITY_CONFLICT:[409,"账号身份与已登记资料不一致"],
  ACCOUNT_IDEMPOTENCY_CONFLICT:[409,"重复请求内容不一致，请重新操作"],
  ACCOUNT_DELETION_NOT_REQUESTABLE:[409,"当前账号已有注销进度或状态已变化，请重新载入"],
  ACCOUNT_DELETION_NOT_CANCELLABLE:[409,"注销申请状态已变化，请重新载入"],
  ACCOUNT_DELETION_PRIVILEGED_ACCOUNT:[409,"请先撤销平台权限，再注销账号"],
  ACCOUNT_DELETION_STORE_OWNER:[409,"请先完成店铺移交或关闭店铺，再注销账号"],
  ACCOUNT_DELETION_OPEN_TRANSACTIONS:[409,"请先完成或取消进行中的订单、售后和退款，再申请注销"],
  ACCOUNT_DELETION_UNAVAILABLE:[503,"注销服务暂不可用，请稍后再试。"],
};

/** Only the authenticated service principal binds the SQL operation. Idempotency receipts and event bodies
 * are constructed by the fixed database entry point and are never supplied by an App request. */
export async function restrictedDeletionAdmission(tx:QueryExecutor,accountId:string,principal:IdentityPrincipal|undefined,
  key:string,cancel?:{requestId:string;expectedVersion:number}):Promise<AccountDeletionRequest>{
  if(!principal || principal.accountId!==accountId || (principal.accountDomain ?? "consumer")!=="consumer" || principal.role!=="consumer")
    throw accountError("此入口仅支持消费者账号",403,"ACCOUNT_CONSUMER_REQUIRED");
  if(!cancel)assertRecentAuthentication(principal);
  await tx.query(`select set_config('app.account_id',$1,true),set_config('app.identity_issuer',$2,true),
    set_config('app.identity_subject',$3,true),set_config('app.deletion_release',$4,true)`,
    [accountId,principal.issuer,principal.subject,process.env.APP_RELEASE_SHA ?? ""]);
  try {
    const result=cancel ? await tx.query<{receipt:AccountDeletionRequest}>(
      "select ido_web_deletion.cancel_request($1::uuid,$2::bigint,$3::uuid) receipt",[cancel.requestId,cancel.expectedVersion,key])
      : await tx.query<{receipt:AccountDeletionRequest}>("select ido_web_deletion.request_account_deletion($1::uuid) receipt",[key]);
    if(!result.rows[0]?.receipt)throw Error("ACCOUNT_DELETION_RECEIPT_INVALID");
    return result.rows[0].receipt;
  }catch(error){
    if(error instanceof Error && "code" in error && error.code==="P0001" && Object.hasOwn(errors,error.message)){
      const [status,text]=errors[error.message]!;
      throw accountError(text,status,error.message);
    }
    throw error;
  }
}
