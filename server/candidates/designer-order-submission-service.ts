import type { IdentityPrincipal } from "../context/account.ts";
import type { Database } from "../core/database.ts";
import { privateResultId, type PrivateResultReader } from "../context/ai-private-result.ts";
import { designerError } from "../context/designer-session.ts";
import { createDesignerOrderAssembly, type DesignerOrderInput } from "../storage/postgres/designer-order-assembly.ts";

const invalid=()=>designerError("ORDER_SUBMISSION_INPUT_INVALID",400);
function object(value:unknown,keys:readonly string[]) {
  if (!value || typeof value!=="object" || Array.isArray(value)) throw invalid();
  const row=value as Record<string,unknown>;
  if (Object.keys(row).some(key=>!keys.includes(key))) throw invalid();
  return row;
}
/** Authenticated-boundary candidate only: principal must come from the existing
 * trusted authenticator, never request JSON. Not registered in runtime/routes.
 * Recovery returns an existing minimal receipt, not a submission intent/queue.
 */
export function createDesignerOrderSubmissionService(database:Database,reader:PrivateResultReader,options:{readonly submissionExpiresAt?:Date}={}) {
  const submissionExpiresAt=options.submissionExpiresAt?new Date(options.submissionExpiresAt):undefined;
  const owner=(principal:IdentityPrincipal)=>{
    if (principal.accountDomain!=="consumer") throw designerError("ORDER_CONSUMER_REQUIRED",403);
    return privateResultId(principal.accountId);
  };
  const authorize=async(tx:Pick<Database,"query">,userId:string)=>{
    await tx.query("select set_config('app.account_id',$1,true)",[userId]);
    if (!(await tx.query("select id from profiles where id=$1 and account_domain='consumer' and account_status='active'",[userId])).rows.length) throw designerError("ORDER_OWNER_UNAVAILABLE",403);
  };
  return {
    submit(principal:IdentityPrincipal,body:unknown,keyHeader:unknown,signal:AbortSignal) {
      const userId=owner(principal),input=captureDesignerOrderSubmission(body,keyHeader);
      return database.run(async tx=>{
        signal.throwIfAborted(); await authorize(tx,userId);
        const bound:Database={query:(sql,params)=>tx.query(sql,params),run:work=>work(tx),health:()=>database.health(),close:async()=>{throw Error("CALLER_OWNS_TRANSACTION");}};
        return createDesignerOrderAssembly(bound,reader,{requireDeliveryAddress:true,...(submissionExpiresAt?{submissionExpiresAt}:{})}).create(userId,input,signal);
      });
    },
    recover(principal:IdentityPrincipal,keyValue:unknown) {
      const userId=owner(principal),key=privateResultId(keyValue);
      return database.run(async tx=>{
        await authorize(tx,userId);
        const row=(await tx.query<{id:string;order_no:string;status:string;payment_status:string}>(`select id,order_no,status,payment_status from orders
          where user_id=$1 and idempotency_key=$2 and metadata->'designer_assembly_version'='1'::jsonb`,[userId,key])).rows[0];
        // Absence is only a current observation: a concurrent submit may commit
        // later. It is not proof that retrying with a fresh key is safe.
        return row?Object.freeze({state:"committed" as const,order:Object.freeze({orderId:row.id,orderNo:row.order_no,status:row.status,paymentStatus:row.payment_status})})
          :Object.freeze({state:"unresolved" as const,order:null});
      });
    },
  };
}

export function captureDesignerOrderSubmission(body:unknown,keyHeader:unknown):DesignerOrderInput {
      const row=object(body,["idempotencyKey","addressId","note","lines"]);
      const key=privateResultId(keyHeader), bodyKey=privateResultId(row.idempotencyKey);
      if (key!==bodyKey) throw designerError("ORDER_IDEMPOTENCY_KEY_MISMATCH",400);
      const addressId=privateResultId(row.addressId);
      if (typeof row.note!=="string" || row.note.length>500 || !Array.isArray(row.lines) || row.lines.length<1 || row.lines.length>50) throw invalid();
      const lines=row.lines.map(value=>{
        const line=object(value,["designVersionId","variantId","quantity","expectedQuoteVersion"]);
        if (typeof line.quantity!=="number" || !Number.isSafeInteger(line.quantity) || line.quantity<1 || line.quantity>99 || typeof line.expectedQuoteVersion!=="string" || !/^[a-f0-9]{64}$/u.test(line.expectedQuoteVersion)) throw invalid();
        return Object.freeze({designVersionId:privateResultId(line.designVersionId),variantId:line.variantId===null?null:privateResultId(line.variantId),quantity:line.quantity,expectedQuoteVersion:line.expectedQuoteVersion});
      });
      const input:DesignerOrderInput=Object.freeze({idempotencyKey:key,addressId,note:row.note,lines:Object.freeze(lines)});
      return input;
}
