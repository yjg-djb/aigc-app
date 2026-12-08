import crypto from "node:crypto";
import type {IncomingMessage} from "node:http";
import type { IdentityPrincipal } from "../context/account.ts";
import { imageDimensions,normalizeProductAsset,parseProductPhotoPath,productPhotoKey,type ProductAssetStorage } from "../context/product-assets.ts";
import { productGovernanceError,type ProductGovernanceRepository } from "../context/product-governance.ts";

/** options.photoInUse: other owners of store photos (crowdfunding covers) that keep a photo public after its first 24 hours. */
export function createProductAssetService(repository:ProductGovernanceRepository,storage:ProductAssetStorage,options:{
  readonly photoInUse?:(storeId:string,photoPath:string)=>Promise<boolean>;
  readonly uploadStore?:(req:IncomingMessage,actor:string)=>Promise<string>;
}={}){
  return{
    async storeProductAsset(principal:IdentityPrincipal,value:unknown,req?:IncomingMessage){
      if(!options.uploadStore)await repository.ensurePrincipal(principal);
      if(principal.role!=="merchant"&&principal.role!=="admin")throw productGovernanceError("当前账号没有商家权限",403,"MERCHANT_ROLE_REQUIRED");
      if(options.uploadStore && !req)throw productGovernanceError("缺少店铺上传凭据",403,"ACTIVE_STORE_REQUIRED");
      const store=options.uploadStore && req ? {id:await options.uploadStore(req,principal.accountId)} : await repository.findActiveStore(principal.accountId);
      if(!store)throw productGovernanceError("当前账号没有可管理的营业店铺",403,"ACTIVE_STORE_REQUIRED");
      const input=normalizeProductAsset(value),sha256=crypto.createHash("sha256").update(input.bytes).digest("hex");
      // Platform-hosted photos are content-addressed (the same photo is stored once; a zone pinned to it never breaks).
      const key=storage.read?productPhotoKey(store.id,sha256,input.extension):`stores/${store.id}/products/${crypto.randomUUID()}.${input.extension}`;
      const stored=await storage.store({key,contentType:input.contentType,bytes:input.bytes});
      return{...stored,sha256,contentType:input.contentType,bytes:input.bytes.length,...(imageDimensions(input.bytes,input.contentType)??{})};
    },
    /**
     * Public read of a platform-hosted photo. A photo is public once the store uses it (cover, gallery or a design zone);
     * a fresh upload is readable for 24 hours so the console can preview it before the product or template is saved.
     */
    async readPublicPhoto(pathname:string,signal:AbortSignal){
      const address=parseProductPhotoPath(pathname);
      if(!address||!storage.read)return null;
      const photo=await storage.read(productPhotoKey(address.storeId,address.sha256,address.extension),signal);
      if(!photo)return null;
      const fresh=photo.lastModified!==null&&Date.now()-photo.lastModified.getTime()<24*3600*1000;
      if(!fresh&&!await repository.isProductPhotoInUse(address.storeId,pathname)&&!await options.photoInUse?.(address.storeId,pathname))return null;
      return{bytes:photo.bytes,contentType:photo.contentType,sha256:address.sha256};
    },
  };
}
export type ProductAssetService=ReturnType<typeof createProductAssetService>;
