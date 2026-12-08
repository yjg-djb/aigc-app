import type {Database} from "../core/database.ts";
import {productGovernanceError,productMutationFingerprint,type ProductGovernanceRepository} from "../context/product-governance.ts";
import {product,constraintError} from "../storage/postgres/product-governance-repository.ts";

type Outcome={outcome:string;item:Record<string,unknown>|null};
const failures:Record<string,readonly [string,number,string]>={
  denied:["当前账号没有办理这项商品操作的权限",403,"PRODUCT_OPERATION_DENIED"],
  missing:["商品不存在或不属于当前店铺",404,"MERCHANT_PRODUCT_NOT_FOUND"],
  stale:["商品内容或状态已变化，请刷新后重试",409,"PRODUCT_MUTATION_STATE_CONFLICT"],
  suspended:["商品已被平台强制下架",409,"PRODUCT_SUSPENDED"],
  locked:["待审核商品不能直接修改，请先撤回为草稿",409,"PRODUCT_REVIEW_LOCKED"],
  must_review:["已上架商品修改后必须重新提交审核",409,"PRODUCT_REVIEW_REQUIRED"],
  conflict:["该操作标识已用于其他内容，请刷新后重试",409,"PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT"],
  audit:["商品审核回执缺少匹配的不可变平台审计",409,"PRODUCT_REVIEW_AUDIT_INVALID"],
  audit_conflict:["商品审核审计键已被其他记录占用",409,"PRODUCT_REVIEW_AUDIT_CONFLICT"],
  batch_audit:["批量商品审核回执缺少匹配的不可变平台审计",409,"PRODUCT_REVIEW_BATCH_AUDIT_INVALID"],
  batch_item_audit:["批量商品审核成功项缺少匹配的不可变平台审计",409,"PRODUCT_REVIEW_BATCH_ITEM_AUDIT_INVALID"],
  PRODUCT_NOT_FOUND:["商品不存在",404,"PRODUCT_NOT_FOUND"],
  PRODUCT_NOT_MARKET_VISIBLE:["请核对店铺资质、商品分类及品牌或 IP 授权后再审核",409,"PRODUCT_NOT_MARKET_VISIBLE"],
  PRODUCT_STORE_NOT_ACTIVE:["商品所属店铺不是正常营业状态",409,"PRODUCT_STORE_NOT_ACTIVE"],
  PRODUCT_REVIEW_VERSION_CONFLICT:["商品审核版本已经变化，请刷新后重新核对",409,"PRODUCT_REVIEW_VERSION_CONFLICT"],
};

function readResult(row?:Outcome){
  if(row?.item && (row.outcome==="replay" || row.outcome==="ok"))return {product:product(row.item),replayed:row.outcome==="replay"};
  const failure=failures[row?.outcome??""];
  if(failure)throw productGovernanceError(...failure);
  throw productGovernanceError("未收到商品操作回执",500);
}
function handleStorage(error:unknown):never{
  const failure=error instanceof Error?failures[error.message]:null;
  if(failure)throw productGovernanceError(...failure);
  return constraintError(error);
}
export function productChanges(db:Database):Pick<ProductGovernanceRepository,"updateProduct"|"reviewProduct"|"reviewProductsBatch">{
  return {
    async updateProduct(shop,actor,id,input){
      const fingerprint=productMutationFingerprint("update",shop,id,input.payload);
      try{
        const result=await db.query<Outcome>("select * from ido_management_ops.edit_product($1,$2,$3,$4,$5::jsonb)",
          [id,input.idempotency_key,fingerprint,input.expected_updated_at??null,input.payload]);
        return readResult(result.rows[0]);
      }catch(error){return handleStorage(error);}
    },
    async reviewProductsBatch(actor,input){
      const fingerprint=productMutationFingerprint("review.batch."+input.decision,actor,null,{reason:input.reason,items:input.items});
      const {rows}=await db.query<{outcome:string;batch:Record<string,unknown>;items:Record<string,unknown>[]}>("select * from ido_management_ops.review_batch($1,$2,$3::jsonb,$4,$5)",
        [input.decision,input.reason,JSON.stringify(input.items),input.idempotencyKey,fingerprint]);
      const row=rows[0];
      if(row?.batch && Array.isArray(row.items))return {batch:row.batch,items:row.items,replayed:row.outcome==="replay"};
      const failure=failures[row?.outcome??""];
      if(failure)throw productGovernanceError(...failure);
      throw productGovernanceError("未收到批量商品审核回执",500);
    },
    reviewProduct(actor,id,version,decision,reason,key){return db.run(async tx=>{
      const shop=(await tx.query<{id:string|null}>("select ido_management_ops.review_shop($1) id",[id])).rows[0]?.id;
      if(!shop)throw productGovernanceError("商品不存在",404,"PRODUCT_NOT_FOUND");
      const fingerprint=productMutationFingerprint("review",shop,id,{reviewVersionId:version,decision,reason});
      try{
        const result=await tx.query<Outcome>("select * from ido_management_ops.review_product($1,$2,$3,$4,$5,$6)",
          [id,version,decision,reason,key,fingerprint]);
        return readResult(result.rows[0]);
      }catch(error){return handleStorage(error);}
    });},
  };
}
