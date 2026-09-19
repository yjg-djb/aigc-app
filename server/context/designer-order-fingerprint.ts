import { createHash } from "node:crypto";
/** Input must already be captured/validated. Same canonical fact in assembly and intent storage. */
export function designerOrderFingerprint(userId:string,input:{addressId:string|null;note:string;lines:readonly {designVersionId:string;variantId:string|null;quantity:number;expectedQuoteVersion:string}[]}) {
  const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
  const lines=input.lines.map(line=>({designVersionId:line.designVersionId,variantId:line.variantId,quantity:line.quantity,expectedQuoteVersion:line.expectedQuoteVersion}))
    .sort((a,b)=>compare(a.designVersionId,b.designVersionId)||compare(a.variantId??"",b.variantId??""));
  return createHash("sha256").update(JSON.stringify({namespace:"designer-order-assembly-v1",userId,addressId:input.addressId,note:input.note,lines})).digest("hex");
}
