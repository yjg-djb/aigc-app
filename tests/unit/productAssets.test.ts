import { describe,expect,it,vi } from "vitest";
import { normalizeProductAsset } from "../../server/context/product-assets.ts";
import { createProductAssetStorage } from "../../server/engines/product-asset-storage.ts";
import { createProductAssetService } from "../../server/orchestration/product-asset-service.ts";

const principal={accountId:"10000000-0000-4000-8000-000000000001",subject:"user",issuer:"test",email:null,displayName:"商家",avatarUrl:null,role:"merchant" as const,assuranceLevel:"aal1" as const,authenticationMethods:[]};
const webp=Buffer.concat([Buffer.from("RIFF"),Buffer.alloc(4),Buffer.from("WEBP"),Buffer.alloc(8)]).toString("base64");

describe("product asset boundary",()=>{
  it("validates the declared image bytes",()=>{
    expect(normalizeProductAsset({contentType:"image/webp",dataBase64:webp})).toMatchObject({contentType:"image/webp",extension:"webp"});
    expect(()=>normalizeProductAsset({contentType:"image/png",dataBase64:webp})).toThrow(/文件类型/u);
  });

  it("fails closed when object storage is unconfigured",async()=>{
    const storage=createProductAssetStorage({});
    await expect(storage.store({key:"x.webp",contentType:"image/webp",bytes:Buffer.from(webp,"base64")})).rejects.toMatchObject({code:"OBJECT_STORAGE_NOT_CONFIGURED"});
  });

  it("checks store ownership before writing",async()=>{
    const repository={ensurePrincipal:vi.fn(),findActiveStore:vi.fn().mockResolvedValue({id:"20000000-0000-4000-8000-000000000001",owner_id:principal.accountId,name:"店铺"})};
    const storage={configured:true,provider:"test",store:vi.fn().mockResolvedValue({path:"asset.webp",url:"https://assets.example/asset.webp"})};
    const service=createProductAssetService(repository as never,storage);
    await expect(service.storeProductAsset(principal,{contentType:"image/webp",dataBase64:webp})).resolves.toMatchObject({path:"asset.webp"});
    expect(storage.store).toHaveBeenCalledOnce();
  });
});
