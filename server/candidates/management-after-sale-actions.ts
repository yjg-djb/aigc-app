import type {IncomingMessage,ServerResponse} from "node:http";
import type {Database} from "../core/database.ts";
import {assertRecentStoreAuthentication,type IdentityPrincipal} from "../context/account.ts";
import {
  afterSaleError,afterSaleFingerprint,assertAfterSaleApprovedAmount,encodeAfterSaleMessageListCursor,normalizeAfterSaleAction,
  normalizeAfterSaleMessage,normalizeAfterSaleMessageListQuery,publicAfterSaleRequest,
  requireAfterSaleUuid,resolveMerchantAutoRefundLimit,type AfterSaleActionInput,type AfterSaleProjectionRow,
} from "../context/after-sales.ts";
import {readJsonBody,send} from "../api/http.mjs";

const actionPath=/^\/api\/(merchant|admin)\/after-sales\/([0-9a-f-]{36})\/(actions|action-receipts\/([0-9a-f-]{36}))$/iu;
const collabPath=/^\/api\/(merchant|admin)\/after-sales\/([0-9a-f-]{36})\/(messages|evidence)(?:\/([0-9a-f-]{36})\/content)?$/iu;
const MERCHANT_REVIEW_ACTIONS=new Set(["accept","reject","request_evidence","receive_return","approve_inspection","reject_inspection","ship_replacement","complete"]);
const PLATFORM_REVIEW_ACTIONS=new Set(["approve","reject"]);
const MERCHANT_REAUTH_ACTIONS=new Set(["accept","approve_inspection"]);

export function managementAfterSaleAction(method:string,pathname:string) {
  const m=actionPath.exec(pathname);
  if(!m || method!==(m[4]?"GET":"POST"))return null;
  return {role:m[1]==="merchant"?"merchant" as const:"platform" as const,id:m[2]!,receipt:m[4]};
}
export function managementAfterSaleCollab(method:string,pathname:string) {
  const m=collabPath.exec(pathname);
  if(!m)return null;
  const kind=m[3] as "messages"|"evidence", evidenceId=m[4];
  if(kind==="evidence" && method!=="GET")return null;
  if(kind==="messages" && evidenceId)return null;
  if(kind==="messages" && method!=="GET" && method!=="POST")return null;
  return {role:m[1]==="merchant"?"merchant" as const:"platform" as const,id:m[2]!,kind,evidenceId};
}
export function isAfterSaleReview(role:"merchant"|"platform",body:unknown) {
  if(!body || typeof body!=="object" || !("action" in body))return false;
  const action=String((body as {action?:unknown}).action ?? "");
  return role==="merchant"?MERCHANT_REVIEW_ACTIONS.has(action):PLATFORM_REVIEW_ACTIONS.has(action);
}

export async function handleAfterSaleReview(db:Database,p:IdentityPrincipal,req:IncomingMessage,res:ServerResponse,
  target:NonNullable<ReturnType<typeof managementAfterSaleAction>>) {
  const {role,receipt}=target,id=requireAfterSaleUuid(target.id,"售后单");
  let input:AfterSaleActionInput|undefined, fp:string|null=null;
  if(!receipt){
    input=normalizeAfterSaleAction(await readJsonBody(req,65536),req.headers["idempotency-key"]);
    if(!isAfterSaleReview(role,input))throw afterSaleError("此入口只负责售后审核",403,"AFTER_SALE_ACTION_FORBIDDEN");
    if(role==="merchant" && MERCHANT_REAUTH_ACTIONS.has(input.action))assertRecentStoreAuthentication(p);
    assertAfterSaleApprovedAmount(role,input);
    fp=afterSaleFingerprint({id,requested:role,...input});
  }
  const key=input?.idempotencyKey??requireAfterSaleUuid(receipt,"回执");
  const autoLimit=resolveMerchantAutoRefundLimit();
  const row=await db.run(async tx=>{
    if(role==="merchant" && input)await tx.query("select set_config('ido.book.auth_time',$1,true)",[String(p.authenticatedAt)]);
    return (await tx.query<{outcome:string;item:Record<string,unknown>|null}>(
      "select * from ido_after_sale.review_case($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",[
        id,input?.action??null,input?.note??null,input?.evidence??null,
        input?.approvedAmount??null,key,fp,!!receipt,input?.logistics??{},autoLimit,
      ])).rows[0];
  });
  if(!row?.item){
    if(row?.outcome==="unhandled"){res.setHeader("X-IDO-Unsupported-Review","1");send(res,409,{code:"AFTER_SALE_REVIEW_NOT_HANDLED"});return true;}
    if(row?.outcome==="missing")throw afterSaleError("售后申请或回执不存在",404,receipt?"AFTER_SALE_ACTION_RECEIPT_NOT_FOUND":"AFTER_SALE_NOT_FOUND");
    if(row?.outcome==="forbidden")throw afterSaleError("无权办理本项售后",403,"AFTER_SALE_ACTION_FORBIDDEN");
    if(row?.outcome==="note")throw afterSaleError("该操作必须填写至少 4 个字符的说明",400,"AFTER_SALE_INPUT_INVALID");
    if(row?.outcome==="logistics")throw afterSaleError("请填写有效的物流公司和运单号",400,"AFTER_SALE_INPUT_INVALID");
    if(row?.outcome==="return_address_required")throw afterSaleError("请先在店铺资料设置退货收件地址，或在同意退货时填写本次退货收件地址",400,"AFTER_SALE_RETURN_ADDRESS_REQUIRED");
    if(row?.outcome==="amount")throw afterSaleError("请填写大于零且不超过申请金额的核准金额",400,"AFTER_SALE_APPROVED_AMOUNT_INVALID");
    throw afterSaleError("售后状态或操作编号已变化",409,row?.outcome==="conflict"?"AFTER_SALE_IDEMPOTENCY_CONFLICT":"AFTER_SALE_TRANSITION_CONFLICT");
  }
  for(const [field,value] of Object.entries(row.item))if(field.endsWith("_at") && typeof value==="string")row.item[field]=new Date(value).toISOString();
  const payload=receipt?row.item:publicAfterSaleRequest(row.item as AfterSaleProjectionRow);
  if(input){res.setHeader("X-Idempotency-Key",key);res.setHeader("X-Idempotency-Replayed",String(row.outcome==="replayed"));}
  res.setHeader("Cache-Control","no-store");send(res,200,payload);return true;
}

export async function handleAfterSaleCollab(db:Database,p:IdentityPrincipal,req:IncomingMessage,res:ServerResponse,url:URL,
  target:NonNullable<ReturnType<typeof managementAfterSaleCollab>>) {
  const id=requireAfterSaleUuid(target.id,"售后单");
  if(target.kind==="evidence"){
    if(target.evidenceId){
      const eid=requireAfterSaleUuid(target.evidenceId,"凭证");
      const row=(await db.query<{content_type:string;byte_length:number;bytes:Buffer}>("select * from ido_after_sale.read_evidence($1,$2)",[id,eid])).rows[0];
      if(!row)throw afterSaleError("售后凭证不存在或当前账号无权访问",404,"AFTER_SALE_EVIDENCE_NOT_FOUND");
      res.setHeader("Cache-Control","no-store, private");
      res.setHeader("Content-Type",String(row.content_type));
      res.setHeader("Content-Length",String(row.byte_length));
      res.setHeader("X-Content-Type-Options","nosniff");
      res.statusCode=200;res.end(Buffer.from(row.bytes));return true;
    }
    let items: readonly Record<string,unknown>[];
    try {
      items=(await db.query<Record<string,unknown>>("select * from ido_after_sale.list_evidence($1)",[id])).rows;
    } catch (error) {
      const code=error&&typeof error==="object"&&"code" in error?String(error.code):"";
      if(code==="P4303")throw afterSaleError("无权访问该售后凭证",403,"AFTER_SALE_ACTION_FORBIDDEN");
      if(code==="P4304")throw afterSaleError("售后申请不存在或无权访问",404,"AFTER_SALE_NOT_FOUND");
      throw error;
    }
    res.setHeader("Cache-Control","no-store");send(res,200,items);return true;
  }
  if(req.method==="GET"){
    const query=normalizeAfterSaleMessageListQuery({cursor:url.searchParams.get("cursor"),limit:url.searchParams.get("limit")},p.accountId,target.role,id);
    let rows: readonly (Record<string,unknown> & { id: string; cursor_created_at?: string; created_at?: unknown })[];
    try {
      rows=(await db.query<Record<string,unknown> & { id: string; cursor_created_at?: string; created_at?: unknown }>(
        "select * from ido_after_sale.list_messages($1,$2,$3::timestamptz,$4::uuid)",
        [id,query.limit+1,query.cursor?.at??null,query.cursor?.id??null],
      )).rows;
    } catch (error) {
      const code=error&&typeof error==="object"&&"code" in error?String(error.code):"";
      if(code==="P4303")throw afterSaleError("无权访问该售后留言",403,"AFTER_SALE_ACTION_FORBIDDEN");
      if(code==="P4304")throw afterSaleError("售后申请不存在或无权访问",404,"AFTER_SALE_NOT_FOUND");
      throw error;
    }
    const page=rows.slice(0,query.limit), last=page.at(-1);
    const items=page.map(({ cursor_created_at: _cursorAt, ...rest }) => { void _cursorAt; return rest; });
    const next_cursor=rows.length>query.limit&&last
      ? encodeAfterSaleMessageListCursor(last.cursor_created_at ?? (last.created_at instanceof Date ? last.created_at.toISOString() : String(last.created_at)), last.id, p.accountId, target.role, id)
      : null;
    res.setHeader("Cache-Control","no-store");send(res,200,{items,next_cursor});return true;
  }
  const input=normalizeAfterSaleMessage(await readJsonBody(req,65536),target.role,req.headers["idempotency-key"]);
  const fp=afterSaleFingerprint({id,...input});
  const row=(await db.query<{outcome:string;item:Record<string,unknown>|null}>(
    "select * from ido_after_sale.post_message($1,$2,$3,$4,$5,$6::jsonb)",[id,input.audience,input.body,input.idempotencyKey,fp,JSON.stringify(input.attachments)])).rows[0];
  if(!row?.item){
    if(row?.outcome==="missing")throw afterSaleError("售后申请不存在或无权访问",404,"AFTER_SALE_NOT_FOUND");
    if(row?.outcome==="rate_limited")throw afterSaleError("消息发送过于频繁，请稍后重试",429,"AFTER_SALE_MESSAGE_RATE_LIMITED");
    if(row?.outcome==="conflict")throw afterSaleError("同一幂等键不能用于不同消息",409,"AFTER_SALE_IDEMPOTENCY_CONFLICT");
    throw afterSaleError("无权发送售后消息",403,"AFTER_SALE_MESSAGE_AUDIENCE_FORBIDDEN");
  }
  res.setHeader("X-Idempotency-Key",input.idempotencyKey);
  res.setHeader("X-Idempotency-Replayed",String(row.outcome==="replayed"));
  send(res,row.outcome==="replayed"?200:201,row.item);return true;
}
