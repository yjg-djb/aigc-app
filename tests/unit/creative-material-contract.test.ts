// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { captureMaterial, materialIds, verifyMaterialBytes } from "../../server/context/creative-material.ts";
import { isAnonymousMaterialRead } from "../../server/api/agent-app-routing.ts";
import { createCreativeMaterialService } from "../../server/orchestration/creative-material-service.ts";
import { createMaterialRepository } from "../../server/storage/postgres/creative-material-repository.ts";
describe("creative material boundaries",()=>{
 it("accepts the exact production material base and retains the existing staging base",()=>{
   const unused=async():Promise<never>=>{ throw Error("unexpected IO during startup"); };
   const repository=createMaterialRepository({query:unused,run:unused,health:unused,close:unused});
   const start=(publicBase:string)=>createCreativeMaterialService({publicBase,repository,
     store:{read:unused,write:unused,remove:unused,sign:unused},privateStorage:{read:unused}});
   const prod="https://api.fcztcx.com/app-api";
   for(const base of [prod,"https://staging.fcztcx.com/mobile-candidate/app-api","https://app.example"])
     expect(()=>start(base)).not.toThrow();
   for(const base of ["https://staging.fcztcx.com/app-api","https://api.fcztcx.com.invalid/app-api",
     "https://api.fcztcx.com:444/app-api","http://api.fcztcx.com/app-api",prod+"/",prod+"?x=1"])
     expect(()=>start(base)).toThrow();
 });
 const bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=","base64");
 const value={name:"相册图",contentType:"image/png",byteLength:bytes.length,md5:createHash("md5").update(bytes).digest("hex")};
 it("rejects oversized, malformed, unsupported and URI-bearing metadata",()=>{
  for(const change of [{byteLength:8388609},{byteLength:17.5},{contentType:"image/svg+xml"},{uri:"file:///photo.png"},{md5:"wrong"}])
   expect(()=>captureMaterial({...value,...change})).toThrow();
 });
 it("checks declared bytes and media format",()=>{
  const input=captureMaterial(value);expect(verifyMaterialBytes(input,bytes)).toMatch(/^[a-f0-9]{64}$/u);
  expect(()=>verifyMaterialBytes(input,Buffer.alloc(bytes.length))).toThrow();
  expect(()=>verifyMaterialBytes({...input,contentType:"video/mp4"},bytes)).toThrow();
 });
 it("limits references and disallows duplicates",()=>{
  const id=randomUUID();expect(materialIds([id])).toEqual([id]);
  for(const ids of [[id,id],Array.from({length:4},()=>randomUUID()),["file:///local"]])expect(()=>materialIds(ids)).toThrow();
 });
 it("only bypasses ingress JWT for exact token/public reads, never upload/preview minting",()=>{
  const id=randomUUID(),read=(url:string,method="GET",headers={})=>isAnonymousMaterialRead({url,method,headers});
  expect(read("/api/ai/materials/"+id+"/public")).toBe(true);
  expect(read("/api/ai/materials/"+id+"/public","HEAD")).toBe(true);
  expect(read("/api/ai/materials/preview?token="+"a".repeat(43))).toBe(true);
  for(const path of ["/api/ai/materials/uploads","/api/ai/materials/ip","/api/ai/materials/"+id+"/preview","/api/ai/materials/"+id+"/public?x=1","/api/ai/materials/preview?token="+"a".repeat(43)+"&token=x"])
    expect(read(path)).toBe(false);
  expect(read("/api/ai/materials/"+id+"/public","POST")).toBe(false);
 });
});
