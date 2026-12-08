import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import type { Database } from "../core/database.ts";
import type { IdentityPrincipal } from "../context/account.ts";
import { managementAccountId } from "../context/management-account.ts";
import { privateResultId,type PrivateResultReader } from "../context/ai-private-result.ts";
import { captureDesignerDeliveryCopy,type DesignerDeliveryCopy } from "../context/designer-delivery-copy.ts";
import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";

const denied=()=>Object.assign(new Error("订单设计资料暂不可读取。"),{code:"DESIGNER_MERCHANT_DELIVERY_UNAVAILABLE",statusCode:404});
export type MerchantDeliveryRecord={order_id:string;order_item_id:string;user_id:string;design_version_id:string;store_id:string;snapshot_json:string;snapshot_sha256:string};
/** Candidate 0138: only the independently authenticated, active order store after payment.
 * Reads the immutable order copy, never the buyer's current generation or a public URL.
 */
export function createDesignerMerchantDeliveryService(database:Database,reader:PrivateResultReader) {
  async function authorize(principal:IdentityPrincipal,itemId:string):Promise<MerchantDeliveryRecord> {
    if(principal.accountDomain!=="store"||principal.role!=="merchant"||principal.accountId!==managementAccountId("store",principal.issuer,principal.subject))throw denied();
    const row=(await database.query<MerchantDeliveryRecord>(`select d.*,i.store_id from designer_order_deliveries d
      join orders o on o.id=d.order_id and o.user_id=d.user_id
      join order_items i on i.id=d.order_item_id and i.order_id=o.id
      join order_fulfillments f on f.id=i.fulfillment_id and f.order_id=o.id and f.store_id=i.store_id
      join stores s on s.id=i.store_id and s.status='active'
      join management_accounts a on a.store_id=s.id and a.id=$2 and a.account_domain='store' and a.status='active'
      join profiles p on p.id=a.id and p.account_domain='store' and p.account_status='active'
      where d.order_item_id=$1 and a.identity_issuer=$3 and a.identity_subject=$4
        and p.identity_issuer=$3 and p.identity_subject=$4 and o.payment_status='paid'
        and o.status in ('paid','processing','shipped','completed') and f.status in ('paid','processing','shipped','completed')`,
      [itemId,principal.accountId,principal.issuer,principal.subject])).rows[0];
    if(!row)throw denied();return row;
  }
  return {
    async read(principal:IdentityPrincipal,item:string,external:AbortSignal,lookup=authorize) {
      const itemId=privateResultId(item),signal=AbortSignal.any([external,AbortSignal.timeout(15000)]);
      signal.throwIfAborted();const row=await lookup(principal,itemId);
      let copy:DesignerDeliveryCopy;
      try {
        if(createHash("sha256").update(row.snapshot_json).digest("hex")!==row.snapshot_sha256)throw denied();
        const snapshot=JSON.parse(row.snapshot_json) as {orderId:string;orderItemId:string;copy:DesignerDeliveryCopy;quote:{storeId:string;designVersionId:string;sourceSha256:string}};
        copy=captureDesignerDeliveryCopy(snapshot.copy);
        if(snapshot.orderId!==row.order_id||snapshot.orderItemId!==itemId||copy.userId!==row.user_id||copy.designVersionId!==row.design_version_id||copy.objectKey!==snapshot.copy.objectKey||snapshot.quote.storeId!==row.store_id||snapshot.quote.designVersionId!==row.design_version_id||snapshot.quote.sourceSha256!==copy.sourceSha256)throw denied();
        assertPrivateStorageIdentity(copy.storageIdentity,reader.storageIdentity);
      }catch{throw denied();}
      signal.throwIfAborted();
      const bytes=await reader.read(copy.objectKey,{signal,maxBytes:copy.byteLength,storageIdentity:copy.storageIdentity});
      signal.throwIfAborted();
      if(!isUint8Array(bytes)||bytes.byteLength!==copy.byteLength||createHash("sha256").update(bytes).digest("hex")!==copy.sha256)throw denied();
      // Permission/payment may change during object IO; discard bytes before returning if it did.
      const current=await lookup(principal,itemId);
      if(current.snapshot_sha256!==row.snapshot_sha256)throw denied();
      assertPrivateStorageIdentity(copy.storageIdentity,reader.storageIdentity);signal.throwIfAborted();
      return {bytes,contentType:copy.contentType};
    },
  };
}
