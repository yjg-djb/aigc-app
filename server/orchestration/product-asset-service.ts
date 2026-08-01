import crypto from "node:crypto";
import type { IdentityPrincipal } from "../context/account.ts";
import { normalizeProductAsset,type ProductAssetStorage } from "../context/product-assets.ts";
import { productGovernanceError,type ProductGovernanceRepository } from "../context/product-governance.ts";

export function createProductAssetService(repository:ProductGovernanceRepository,storage:ProductAssetStorage){
  return{
    async storeProductAsset(principal:IdentityPrincipal,value:unknown){
      await repository.ensurePrincipal(principal);
      if(principal.role!=="merchant"&&principal.role!=="admin")throw productGovernanceError("当前账号没有商家权限",403,"MERCHANT_ROLE_REQUIRED");
      const store=await repository.findActiveStore(principal.accountId);
      if(!store)throw productGovernanceError("当前账号没有可管理的营业店铺",403,"ACTIVE_STORE_REQUIRED");
      const input=normalizeProductAsset(value),key=`stores/${store.id}/products/${crypto.randomUUID()}.${input.extension}`;
      return storage.store({key,contentType:input.contentType,bytes:input.bytes});
    },
  };
}
export type ProductAssetService=ReturnType<typeof createProductAssetService>;
