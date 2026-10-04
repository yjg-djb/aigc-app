import type { IdentityPrincipal } from "../context/account.ts";
import { createHash } from "node:crypto";
import type { Database,QueryExecutor } from "../core/database.ts";
import { privateResultId,type PrivateResultReader } from "../context/ai-private-result.ts";
import { designerError } from "../context/designer-session.ts";
import { normalizeAddressInput } from "../context/commerce.ts";
import { designerOrderFingerprint } from "../context/designer-order-fingerprint.ts";
import { createDesignerPurchaseCheckoutRepository } from "../storage/postgres/designer-purchase-checkout.ts";
import { captureDesignerOrderSubmission,createDesignerOrderSubmissionService } from "./designer-order-submission-service.ts";
import { designerOrderInvalidationCode,verifyDesignerOrderInvalidationSchema } from "../storage/postgres/designer-order-invalidation-schema.ts";

type Intent={idempotency_key:string;request_fingerprint:string;payload:unknown;state:"prepared"|"resolved"|"expired"|"invalidated";order_id:string|null;expires_at:Date;expired:boolean};
type Receipt={id:string;order_no:string;status:string;payment_status:string;checkout_request_fingerprint:string;candidate:unknown};
const fail=(code:string)=>designerError(`ORDER_INTENT_${code}`,409);
/** Unregistered 0138 candidate. No automatic purchase/retry, no client-session authority. */
export function createDesignerOrderIntentsService(database:Database,reader:PrivateResultReader,options:{
  stageDelivery?(userId:string,designVersionId:string,signal:AbortSignal):Promise<unknown>;
}={}) {
  const owner=(principal:IdentityPrincipal)=>{if(principal.accountDomain!=="consumer")throw designerError("ORDER_CONSUMER_REQUIRED",403);return privateResultId(principal.accountId);};
  const scoped=(tx:QueryExecutor):Database=>({query:(sql,params)=>tx.query(sql,params),run:work=>work(tx),health:()=>database.health(),close:async()=>{throw Error("CALLER_OWNS_TRANSACTION");}});
  async function authorize(tx:QueryExecutor,userId:string) {
    await tx.query("select set_config('app.account_id',$1,true)",[userId]);
    if (!(await tx.query("select id from profiles where id=$1 and account_domain='consumer' and account_status='active'",[userId])).rows.length) throw designerError("ORDER_OWNER_UNAVAILABLE",403);
  }
  const lock=(tx:QueryExecutor,userId:string,key:string)=>tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`order:${userId}:${key}`]);
  const read=async(tx:QueryExecutor,userId:string,key:string)=>(await tx.query<Intent>("select *,expires_at<=designer_order_intent_now() expired from designer_order_intents where user_id=$1 and idempotency_key=$2 for update",[userId,key])).rows[0];
  async function reconcile(tx:QueryExecutor,userId:string,intent:Intent) {
    const order=(await tx.query<Receipt>("select id,order_no,status,payment_status,checkout_request_fingerprint,metadata->'designer_assembly_version' candidate from orders where user_id=$1 and idempotency_key=$2",[userId,intent.idempotency_key])).rows[0];
    if(order) {
      if(order.candidate!==1 || order.checkout_request_fingerprint!==intent.request_fingerprint)throw fail("KEY_CONFLICT");
      if(intent.state!=="resolved")await tx.query("update designer_order_intents set state='resolved',payload=null,order_id=$3 where user_id=$1 and idempotency_key=$2",[userId,intent.idempotency_key,order.id]);
      return Object.freeze({idempotencyKey:intent.idempotency_key,state:"resolved" as const,expiresAt:intent.expires_at.toISOString(),order:{orderId:order.id,orderNo:order.order_no,status:order.status,paymentStatus:order.payment_status}});
    }
    if(intent.state==="resolved")throw fail("ORDER_MISSING");
    if(intent.expired && intent.state==="prepared")await tx.query("update designer_order_intents set state='expired',payload=null where user_id=$1 and idempotency_key=$2",[userId,intent.idempotency_key]);
    return Object.freeze({idempotencyKey:intent.idempotency_key,state:intent.state==="prepared"&&intent.expired?"expired" as const:intent.state,expiresAt:intent.expires_at.toISOString(),order:null});
  }
  async function reviewPrepared(tx:QueryExecutor,userId:string,intent:Intent) {
    const input=captureDesignerOrderSubmission(intent.payload,intent.idempotency_key);
    if(designerOrderFingerprint(userId,input)!==intent.request_fingerprint)throw fail("PAYLOAD_MISMATCH");
    const checkout=await createDesignerPurchaseCheckoutRepository(scoped(tx)).prepare(userId,input.lines);
    const address=(await tx.query<{recipient:string;phone:string;province:string;city:string;district:string;detail:string}>(
      "select recipient,phone,province,city,district,detail from addresses where id=$1 and user_id=$2 for share",[input.addressId,userId])).rows[0];
    if(!address)throw fail("ADDRESS_UNAVAILABLE");normalizeAddressInput(address);
    const lines=[];
    for(const quote of checkout.lines){
      const names=(await tx.query<{product_name:string;variant_name:string|null}>("select p.name product_name,v.name variant_name from products p left join product_variants v on v.id=$2 and v.product_id=p.id where p.id=$1",[quote.productId,quote.variantId])).rows[0];
      if(!names)throw fail("REVIEW_CHANGED");
      lines.push({designVersionId:quote.designVersionId,variantId:quote.variantId,productName:names.product_name,variantName:names.variant_name,
        quantity:quote.quantity,unitPriceMinor:quote.unitPriceMinor,shippingFeeMinor:quote.shippingFeeMinor,totalMinor:quote.totalMinor});
    }
    const basis={idempotencyKey:intent.idempotency_key,address,lines,note:input.note,totalMinor:checkout.totalMinor,currency:"CNY" as const,amountUnit:"CNY_fen" as const};
    const reviewVersion=createHash("sha256").update(JSON.stringify([intent.request_fingerprint,basis])).digest("hex");
    return {...basis,reviewVersion};
  }
  return {
    invalidate(principal:IdentityPrincipal,keyValue:unknown,signal:AbortSignal) {
      const userId=owner(principal),key=privateResultId(keyValue);
      return database.run(async tx=>{
        signal.throwIfAborted();await lock(tx,userId,key);await authorize(tx,userId);
        await verifyDesignerOrderInvalidationSchema(tx);signal.throwIfAborted();
        const saved=await read(tx,userId,key);if(!saved)throw fail("NOT_FOUND");
        const current=await reconcile(tx,userId,saved);signal.throwIfAborted();
        if(current.state!=="prepared")return current;
        const input=captureDesignerOrderSubmission(saved.payload,key);
        if(designerOrderFingerprint(userId,input)!==saved.request_fingerprint)throw fail("PAYLOAD_MISMATCH");
        let reason:string|null=null;
        try {
          await createDesignerPurchaseCheckoutRepository(scoped(tx)).prepare(userId,input.lines);
          const address=(await tx.query("select recipient,phone,province,city,district,detail from addresses where id=$1 and user_id=$2 for share",[input.addressId,userId])).rows[0];
          if(!address)throw fail("ADDRESS_UNAVAILABLE");normalizeAddressInput(address);
        } catch(error) {
          reason=designerOrderInvalidationCode(error);if(reason===null)throw error;
        }
        signal.throwIfAborted();
        if(reason===null)return current;
        // The original key lock spans revalidation and this terminal write.
        // Unknown failures never discard an intent, and no price/address is edited.
        await tx.query("update designer_order_intents set state='invalidated',payload=null,invalidation_code=$3 where user_id=$1 and idempotency_key=$2",[userId,key,reason]);
        signal.throwIfAborted();return reconcile(tx,userId,(await read(tx,userId,key))!);
      });
    },
    review(principal:IdentityPrincipal,keyValue:unknown) {
      const userId=owner(principal),key=privateResultId(keyValue);
      return database.run(async tx=>{
        await lock(tx,userId,key);await authorize(tx,userId);const saved=await read(tx,userId,key);
        if(!saved)return {intent:null,review:null};
        const intent=await reconcile(tx,userId,saved);
        return {intent,review:intent.state==="prepared"?await reviewPrepared(tx,userId,saved):null};
      });
    },
    prepare(principal:IdentityPrincipal,body:unknown,keyHeader:unknown) {
      const userId=owner(principal),input=captureDesignerOrderSubmission(body,keyHeader),fingerprint=designerOrderFingerprint(userId,input);
      return database.run(async tx=>{
        await lock(tx,userId,input.idempotencyKey);await authorize(tx,userId);
        const existing=await read(tx,userId,input.idempotencyKey);
        if(existing){if(existing.request_fingerprint!==fingerprint)throw fail("KEY_CONFLICT");return reconcile(tx,userId,existing);}
        const order=(await tx.query<Receipt>("select id,checkout_request_fingerprint,metadata->'designer_assembly_version' candidate from orders where user_id=$1 and idempotency_key=$2",[userId,input.idempotencyKey])).rows[0];
        if(order && (order.candidate!==1 || order.checkout_request_fingerprint!==fingerprint))throw fail("KEY_CONFLICT");
        if(!order) {
          await createDesignerPurchaseCheckoutRepository(scoped(tx)).prepare(userId,input.lines);
          const address=(await tx.query("select recipient,phone,province,city,district,detail from addresses where id=$1 and user_id=$2 for share",[input.addressId,userId])).rows[0];
          if(!address)throw fail("ADDRESS_UNAVAILABLE");normalizeAddressInput(address);
        }
        await tx.query("insert into designer_order_intents(user_id,idempotency_key,request_fingerprint,payload) values($1,$2,$3,$4::jsonb)",[userId,input.idempotencyKey,fingerprint,JSON.stringify(input)]);
        return reconcile(tx,userId,(await read(tx,userId,input.idempotencyKey))!);
      });
    },
    inspect(principal:IdentityPrincipal,keyValue:unknown) {
      const userId=owner(principal),key=privateResultId(keyValue);
      return database.run(async tx=>{await lock(tx,userId,key);await authorize(tx,userId);const intent=await read(tx,userId,key);return intent?reconcile(tx,userId,intent):null;});
    },
    async commit(principal:IdentityPrincipal,keyValue:unknown,signal:AbortSignal,expectedReviewVersion?:string) {
      const userId=owner(principal),key=privateResultId(keyValue);
      if(options.stageDelivery) {
        // Admit the exact saved intent before copying. Release the transaction
        // before object IO; the final order transaction rechecks all authority.
        const versions=await database.run(async tx=>{
          signal.throwIfAborted();await lock(tx,userId,key);await authorize(tx,userId);
          const intent=await read(tx,userId,key);if(!intent)throw fail("NOT_FOUND");
          if((await reconcile(tx,userId,intent)).state!=="prepared")return [];
          if(expectedReviewVersion!==undefined && (await reviewPrepared(tx,userId,intent)).reviewVersion!==expectedReviewVersion)throw fail("REVIEW_CHANGED");
          const input=captureDesignerOrderSubmission(intent.payload,key);
          if(designerOrderFingerprint(userId,input)!==intent.request_fingerprint)throw fail("PAYLOAD_MISMATCH");
          await createDesignerPurchaseCheckoutRepository(scoped(tx)).prepare(userId,input.lines);
          const address=(await tx.query("select recipient,phone,province,city,district,detail from addresses where id=$1 and user_id=$2 for share",[input.addressId,userId])).rows[0];
          if(!address)throw fail("ADDRESS_UNAVAILABLE");normalizeAddressInput(address);
          return [...new Set(input.lines.map(line=>line.designVersionId))].sort();
        });
        for(const version of versions){signal.throwIfAborted();await options.stageDelivery(userId,version,signal);}
      }
      return database.run(async tx=>{
        signal.throwIfAborted();await lock(tx,userId,key);await authorize(tx,userId);
        const intent=await read(tx,userId,key);if(!intent)throw fail("NOT_FOUND");
        const current=await reconcile(tx,userId,intent);
        if(current.state!=="prepared")return current;
        if(expectedReviewVersion!==undefined && (await reviewPrepared(tx,userId,intent)).reviewVersion!==expectedReviewVersion)throw fail("REVIEW_CHANGED");
        const input=captureDesignerOrderSubmission(intent.payload,key);
        if(designerOrderFingerprint(userId,input)!==intent.request_fingerprint)throw fail("PAYLOAD_MISMATCH");
        await createDesignerOrderSubmissionService(scoped(tx),reader,{submissionExpiresAt:intent.expires_at}).submit(principal,input,key,signal);
        // After admission, resolve even if time crossed the intent deadline: the
        // order is already authoritative and its own payment deadline is distinct.
        return reconcile(tx,userId,intent);
      });
    },
    recent(principal:IdentityPrincipal,beforeKey?:unknown) {
      const userId=owner(principal),cursor=beforeKey===undefined?null:privateResultId(beforeKey);
      return database.run(async tx=>{
        await authorize(tx,userId);
        if(cursor && !(await tx.query("select idempotency_key from designer_order_intents where user_id=$1 and idempotency_key=$2",[userId,cursor])).rows.length)throw fail("CURSOR_INVALID");
        const rows=(await tx.query<{idempotency_key:string;state:string;expires_at:Date;created_at:Date;order_id:string|null}>(`select i.idempotency_key,
          case when o.id is not null then 'resolved' when i.expires_at<=designer_order_intent_now() and i.state='prepared' then 'expired' else i.state end state,
          i.expires_at,i.created_at,o.id order_id from designer_order_intents i left join orders o on o.user_id=i.user_id and o.idempotency_key=i.idempotency_key
          and o.checkout_request_fingerprint=i.request_fingerprint and o.metadata->'designer_assembly_version'='1'::jsonb
          where i.user_id=$1 and ($2::uuid is null or (i.created_at,i.idempotency_key)<(select created_at,idempotency_key from designer_order_intents where user_id=$1 and idempotency_key=$2))
          order by i.created_at desc,i.idempotency_key desc limit 21`,[userId,cursor])).rows;
        return Object.freeze({items:rows.slice(0,20).map(row=>({idempotencyKey:row.idempotency_key,state:row.state,expiresAt:row.expires_at.toISOString(),createdAt:row.created_at.toISOString(),orderId:row.order_id})),hasMore:rows.length>20,nextKey:rows.length>20?rows[19]!.idempotency_key:null});
      });
    },
  };
}
