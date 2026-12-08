import type {IncomingMessage,ServerResponse} from "node:http";
import type {Database} from "../core/database.ts";
import {assertRecentStoreAuthentication,type IdentityPrincipal} from "../context/account.ts";
import {afterSaleError,afterSaleFingerprint,assertAfterSaleApprovedAmount,normalizeAfterSaleAction,requireAfterSaleUuid,
  type AfterSaleActionInput} from "../context/after-sales.ts";
import {readJsonBody,send} from "../api/http.mjs";

const path=/^\/api\/(merchant|admin)\/after-sales\/([0-9a-f-]{36})\/(actions|action-receipts\/([0-9a-f-]{36}))$/iu;
export function managementAfterSaleAction(method:string,pathname:string) {
  const m=path.exec(pathname);
  if(!m || method!==(m[4]?"GET":"POST"))return null;
  return {role:m[1]==="merchant"?"merchant" as const:"platform" as const,id:m[2]!,receipt:m[4]};
}
export function isAfterSaleReview(role:"merchant"|"platform",body:unknown) {
  return !!body && typeof body==="object" && "action" in body && body.action===(role==="merchant"?"accept":"approve");
}

export async function handleAfterSaleReview(db:Database,p:IdentityPrincipal,req:IncomingMessage,res:ServerResponse,
  target:NonNullable<ReturnType<typeof managementAfterSaleAction>>) {
  const {role,receipt}=target,id=requireAfterSaleUuid(target.id,"售后单");
  let input:AfterSaleActionInput|undefined, fp:string|null=null;
  if(!receipt){
    input=normalizeAfterSaleAction(await readJsonBody(req,65536),req.headers["idempotency-key"]);
    if(!isAfterSaleReview(role,input))throw afterSaleError("此入口只负责售后审核",403,"AFTER_SALE_ACTION_FORBIDDEN");
    if(role==="merchant")assertRecentStoreAuthentication(p);
    assertAfterSaleApprovedAmount(role,input);
    fp=afterSaleFingerprint({id,requested:role,...input});
  }
  const key=input?.idempotencyKey??requireAfterSaleUuid(receipt,"回执");
  const row=await db.run(async tx=>{
    if(role==="merchant" && input)await tx.query("select set_config('ido.book.auth_time',$1,true)",[String(p.authenticatedAt)]);
    return (await tx.query<{outcome:string;item:Record<string,unknown>|null}>(
      "select * from ido_after_sale.review_case($1,$2,$3,$4,$5,$6,$7,$8)",[id,input?.action??null,input?.note??null,input?.evidence??null,
        input?.approvedAmount??null,key,fp,!!receipt])).rows[0];
  });
  if(!row?.item){
    if(row?.outcome==="unhandled"){res.setHeader("X-IDO-Unsupported-Review","1");send(res,409,{code:"AFTER_SALE_REVIEW_NOT_HANDLED"});return true;}
    if(row?.outcome==="missing")throw afterSaleError("售后申请或回执不存在",404,receipt?"AFTER_SALE_ACTION_RECEIPT_NOT_FOUND":"AFTER_SALE_NOT_FOUND");
    if(row?.outcome==="forbidden")throw afterSaleError("无权办理本项售后",403,"AFTER_SALE_ACTION_FORBIDDEN");
    if(row?.outcome==="amount")throw afterSaleError("请填写大于零且不超过申请金额的核准金额",400,"AFTER_SALE_APPROVED_AMOUNT_INVALID");
    throw afterSaleError("售后状态或操作编号已变化",409,row?.outcome==="conflict"?"AFTER_SALE_IDEMPOTENCY_CONFLICT":"AFTER_SALE_TRANSITION_CONFLICT");
  }
  // The management read views serialize timestamptz through the pg Date codec.
  for(const [field,value] of Object.entries(row.item))if(field.endsWith("_at") && typeof value==="string")row.item[field]=new Date(value).toISOString();
  if(input){res.setHeader("X-Idempotency-Key",key);res.setHeader("X-Idempotency-Replayed",String(row.outcome==="replayed"));}
  res.setHeader("Cache-Control","no-store");send(res,200,row.item);return true;
}
