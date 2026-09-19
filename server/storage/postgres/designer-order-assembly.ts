import { designerOrderFingerprint } from "../../context/designer-order-fingerprint.ts";
import type { Database } from "../../core/database.ts";
import { privateResultId, type PrivateResultReader } from "../../context/ai-private-result.ts";
import { designerError } from "../../context/designer-session.ts";
import { normalizeAddressInput } from "../../context/commerce.ts";
import { createDesignerPurchaseCheckoutRepository, type DesignerCheckoutLine } from "./designer-purchase-checkout.ts";
import { createDesignerOrderDeliveriesRepository, type DesignerOrderDeliveryLine } from "./designer-order-deliveries-repository.ts";

export interface DesignerOrderInput {
  readonly idempotencyKey: string;
  readonly addressId: string | null;
  readonly note: string;
  readonly lines: readonly DesignerCheckoutLine[];
}
const fail = (code: string) => designerError(`ORDER_${code}`,409);
const money = (minor: number) => `${Math.floor(minor/100)}.${String(minor%100).padStart(2,"0")}`;
const compare = (a: string,b: string) => a < b ? -1 : a > b ? 1 : 0;

/** Unregistered internal candidate. Creates no payment/notification and does not
 * mutate the legacy cart. Requires the 0137 schema and already staged copies.
 * A successful standalone call commits order + snapshots + inventory together;
 * a transaction-bound Database preserves its caller's rollback boundary.
 */
export function createDesignerOrderAssembly(database: Database, reader: PrivateResultReader, options: { readonly requireDeliveryAddress?: boolean; readonly submissionExpiresAt?: Date } = {}) {
  const requireDeliveryAddress=options.requireDeliveryAddress===true;
  const submissionExpiresAt=options.submissionExpiresAt?.toISOString();
  return {
    create(user: string,input: DesignerOrderInput,signal: AbortSignal) {
      const userId=privateResultId(user), key=privateResultId(input.idempotencyKey);
      const addressId=input.addressId === null ? null : privateResultId(input.addressId), note=input.note;
      if (typeof note !== "string" || note.length>1000 || !Array.isArray(input.lines) || input.lines.length<1 || input.lines.length>50) throw fail("INPUT_INVALID");
      const seen=new Set<string>();
      const lines=input.lines.map(line => {
        if (!line || typeof line !== "object") throw fail("INPUT_INVALID");
        const designVersionId=privateResultId(line.designVersionId), variantId=line.variantId === null ? null : privateResultId(line.variantId);
        if (!Number.isSafeInteger(line.quantity) || line.quantity<1 || line.quantity>99 || typeof line.expectedQuoteVersion!=="string" || !/^[a-f0-9]{64}$/u.test(line.expectedQuoteVersion)) throw fail("INPUT_INVALID");
        const identity=`${designVersionId}:${variantId ?? "base"}`;
        if (seen.has(identity)) throw fail("DUPLICATE_LINE"); seen.add(identity);
        return Object.freeze({ designVersionId,variantId,quantity:line.quantity,expectedQuoteVersion:line.expectedQuoteVersion });
      }).sort((a,b)=>compare(a.designVersionId,b.designVersionId)||compare(a.variantId??"",b.variantId??""));
      const fingerprint=designerOrderFingerprint(userId,{addressId,note,lines});
      return database.run(async tx => {
        signal.throwIfAborted();
        await tx.query("select set_config('app.account_id',$1,true)",[userId]);
        // Same idempotency namespace as legacy checkout: competing paths cannot
        // both claim a key. No source/catalog locks are taken on a receipt replay.
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`order:${userId}:${key}`]);
        if (!(await tx.query("select id from profiles where id=$1 and account_status='active'",[userId])).rows.length) throw fail("OWNER_UNAVAILABLE");
        const existing=(await tx.query<{id:string;order_no:string;status:string;payment_status:string;checkout_request_fingerprint:string;candidate:unknown}>(
          "select id,order_no,status,payment_status,checkout_request_fingerprint,metadata->'designer_assembly_version' candidate from orders where user_id=$1 and idempotency_key=$2",[userId,key])).rows[0];
        if (existing) {
          if (existing.candidate!==1 || existing.checkout_request_fingerprint!==fingerprint) throw fail("IDEMPOTENCY_CONFLICT");
          signal.throwIfAborted();
          return Object.freeze({ orderId:existing.id,orderNo:existing.order_no,status:existing.status,paymentStatus:existing.payment_status,replayed:true });
        }
        const bound: Database={ query:(sql,params)=>tx.query(sql,params),run:work=>work(tx),health:()=>database.health(),close:async()=>{throw Error("CALLER_OWNS_TRANSACTION");} };
        const prepared=await createDesignerPurchaseCheckoutRepository(bound).prepare(userId,lines);
        const address=addressId === null ? null : (await tx.query("select recipient,phone,province,city,district,detail from addresses where id=$1 and user_id=$2 for share",[addressId,userId])).rows[0];
        if (addressId!==null && !address) throw fail("ADDRESS_UNAVAILABLE");
        if (requireDeliveryAddress) {
          if (!address) throw fail("ADDRESS_REQUIRED");
          // Existing address completeness contract, not a new delivery-region or
          // telephone-format policy. Replay intentionally precedes this check.
          normalizeAddressInput(address);
        }
        if(submissionExpiresAt && !(await tx.query<{valid:boolean}>("select clock_timestamp()<$1::timestamptz valid",[submissionExpiresAt])).rows[0]!.valid)throw fail("INTENT_EXPIRED");
        const created=(await tx.query<{id:string;order_no:string;status:string;payment_status:string}>(`insert into orders(order_no,user_id,address_id,address_snapshot,subtotal,shipping_fee,total,note,idempotency_key,checkout_request_fingerprint,metadata,payment_due_at)
          values('OD'||to_char(clock_timestamp(),'YYYYMMDD')||lpad(nextval('order_number_sequence')::text,10,'0'),$1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9,'{"designer_assembly_version":1}'::jsonb,clock_timestamp()+interval '30 minutes') returning id,order_no,status,payment_status`,
          [userId,addressId,address?JSON.stringify(address):null,money(prepared.subtotalMinor),money(prepared.shippingFeeMinor),money(prepared.totalMinor),note,key,fingerprint])).rows[0];
        if (!created) throw fail("CREATE_FAILED");
        const storeTotals=new Map<string,number>(), fulfillments=new Map<string,string>();
        for (const quote of prepared.lines) storeTotals.set(quote.storeId,(storeTotals.get(quote.storeId)??0)+quote.subtotalMinor);
        for (const [storeId,subtotal] of [...storeTotals].sort(([a],[b])=>compare(a,b))) {
          const row=(await tx.query<{id:string}>("insert into order_fulfillments(order_id,store_id,store_name,subtotal) select $1,id,name,$3 from stores where id=$2 returning id",[created.id,storeId,money(subtotal)])).rows[0];
          if (!row) throw fail("CREATE_FAILED"); fulfillments.set(storeId,row.id);
        }
        const bindings: DesignerOrderDeliveryLine[]=[];
        for (const quote of prepared.lines) {
          const item=(await tx.query<{id:string}>(`insert into order_items(order_id,fulfillment_id,product_id,variant_id,store_id,product_name,sku,unit_price,quantity,customization,line_total,price_version)
            select $1,$2,p.id,$3,p.store_id,p.name,v.sku,$4,$5,$6::jsonb,$7,$8 from products p left join product_variants v on v.id=$3 and v.product_id=p.id where p.id=$9 returning id`,
            [created.id,fulfillments.get(quote.storeId),quote.variantId,money(quote.unitPriceMinor),quote.quantity,JSON.stringify({designer_purchase:{designVersionId:quote.designVersionId,quoteVersion:quote.quoteVersion}}),money(quote.subtotalMinor),quote.catalogPriceVersion,quote.productId])).rows[0];
          if (!item) throw fail("CREATE_FAILED");
          bindings.push({orderItemId:item.id,designVersionId:quote.designVersionId,variantId:quote.variantId,quantity:quote.quantity,expectedQuoteVersion:quote.quoteVersion});
        }
        await createDesignerOrderDeliveriesRepository(bound,reader).bind(userId,created.id,bindings,signal);
        // Bind must observe pre-deduction stock. Aggregate each SKU once; distinct
        // design order items remain separate for the existing restoration path.
        const stock=new Map<string,{productId:string;storeId:string;quantity:number}>();
        for (const quote of prepared.lines) if (quote.variantId) {
          const previous=stock.get(quote.variantId);
          stock.set(quote.variantId,{productId:quote.productId,storeId:quote.storeId,quantity:(previous?.quantity??0)+quote.quantity});
        }
        for (const [variantId,line] of [...stock].sort(([a],[b])=>compare(a,b))) {
          signal.throwIfAborted();
          const changed=(await tx.query<{previous_stock:number;new_stock:number}>("update product_variants set stock=stock-$2,updated_at=now() where id=$1 and product_id=$3 and stock>=$2 returning stock+$2 previous_stock,stock new_stock",[variantId,line.quantity,line.productId])).rows[0];
          if (!changed) throw fail("STOCK_SHORTAGE");
          await tx.query(`insert into inventory_movements(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,reference_type,reference_id,created_by,metadata)
            values($1,$2,$3,'decrease',$4,$5,$6,'checkout','订单创建扣减','order',$7,$8,$9::jsonb)`,
            [line.storeId,line.productId,variantId,changed.previous_stock,changed.new_stock,-line.quantity,created.id,userId,JSON.stringify({order_no:created.order_no,designer_assembly_version:1})]);
        }
        signal.throwIfAborted();
        return Object.freeze({orderId:created.id,orderNo:created.order_no,status:created.status,paymentStatus:created.payment_status,replayed:false});
      });
    },
  };
}
