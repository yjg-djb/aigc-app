// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createDesignerReferenceService } from "../../server/orchestration/designer-reference-service.ts";
import type { DesignerReferenceGrant, DesignerReferenceRepository, DesignerReferenceSource } from "../../server/context/designer-reference.ts";
it("sends the template and three authorized material images to both generation stages and rejects revocation",async()=>{
 const owner=randomUUID(),id=randomUUID(),bytes=Buffer.from("actual image bytes"),sha=createHash("sha256").update(bytes).digest("hex");
 let extra:DesignerReferenceSource[]=Array.from({length:3},()=>({kind:"material",material:{id:randomUUID(),ownerId:owner,name:"IP",contentType:"image/png",byteLength:bytes.length,md5:"a".repeat(32),objectKey:"synthetic",publicUrl:"https://app.example/private",state:"ready",sha256:sha}}));
 const grants=new Map<string,DesignerReferenceGrant>();
 const repo:DesignerReferenceRepository={resolve:async()=>({kind:"catalog",productId:randomUUID(),storeId:randomUUID(),address:"https://catalog.example/a.png"}),resolveMaterials:async()=>extra,save:async(k,v)=>{grants.set(k,v);},find:async k=>grants.get(k)??null,prune:async()=>0};
 const main:DesignerReferenceSource={kind:"catalog",productId:randomUUID(),storeId:randomUUID(),address:"https://catalog.example/a.png"};repo.resolve=async()=>main;
 const service=createDesignerReferenceService({repository:repo,storage:{storageIdentity:"synthetic",read:vi.fn()},catalog:async()=>({bytes,sha256:sha,contentType:"image/png"}),origin:"https://app.example",ttlMs:60000,
  materialStore:{read:async()=>bytes,sign:vi.fn(),write:vi.fn(),remove:vi.fn()}});
 const signal=new AbortController().signal,input={creative:{text:"设计"},skip_presentation:true};
 const prepared=await service.prepare(owner,id,input,signal);
 const urls=(prepared.image as {reference_images:string[]}).reference_images;
 expect(urls).toHaveLength(4);expect(new Set(urls).size).toBe(4);expect((prepared.creative as {images:string[]}).images).toEqual(urls);
 await service.assertPrepared(owner,id,prepared,signal);
 extra=extra.slice(1);await expect(service.assertPrepared(owner,id,prepared,signal)).rejects.toMatchObject({code:"AI_DESIGNER_REFERENCE_UNAVAILABLE"});
 const token=new URL(urls[1]!).searchParams.get("access_token")!;
 await expect(service.read(token,signal)).rejects.toMatchObject({code:"AI_DESIGNER_REFERENCE_UNAVAILABLE"});
 expect(input).toEqual({creative:{text:"设计"},skip_presentation:true});
});
