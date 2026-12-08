import type {Database} from "../core/database.ts";
import {productGovernanceError,productMutationFingerprint,type ProductGovernanceRepository} from "../context/product-governance.ts";
import {product as toProduct,constraintError} from "../storage/postgres/product-governance-repository.ts";

export function productCreation(db:Database):Pick<ProductGovernanceRepository,"createProduct"|"findActiveProductCategory"> {
  return {
    async findActiveProductCategory(id){
      return (await db.query<{id:string;name:string}>("select * from ido_management_ops.active_creation_category($1)",[id])).rows[0]??null;
    },
    createProduct(storeId,actorId,input){return db.run(async tx=>{
      const fingerprint=productMutationFingerprint("create",storeId,null,input.payload);
      try{
        const opened=(await tx.query<{outcome:string;item:Record<string,unknown>}>(
          "select * from ido_management_ops.create_product($1,$2,$3,$4,$5::jsonb)",[actorId,storeId,input.idempotency_key,fingerprint,input.payload])).rows[0];
        if(opened?.outcome==="conflict")throw productGovernanceError("该操作标识已用于其他内容，请刷新后重试",409,"PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT");
        if(!opened?.item)throw productGovernanceError("当前账号不能在此店铺创建商品",403,"ACTIVE_STORE_REQUIRED");
        return {product:toProduct(opened.item),replayed:opened.outcome==="replay"};
      }catch(error){return constraintError(error);}
    });},
  };
}
