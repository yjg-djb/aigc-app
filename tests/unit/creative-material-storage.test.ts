import {randomUUID,createHash} from "node:crypto";
import {describe,it,expect} from "vitest";
import {ossStorageFixture} from "../fixtures/oss-private-storage.ts";
import {createOssPrivateResultStorage} from "../../server/engines/oss-private-result-storage.ts";
import {createMaterialOssStore} from "../../server/engines/creative-material-oss.ts";
import {materialKey,type Material} from "../../server/context/creative-material.ts";
import {safetyPng} from "../fixtures/agent-safety-review.ts";
const signal=()=>new AbortController().signal;
function setup(){
 const f=ossStorageFixture(),privacy=createOssPrivateResultStorage(f.config,f.fetcher);
 const fetcher:typeof fetch=(url,init)=>f.fetcher(String(url).replace(".oss-cn-shenzhen.aliyuncs.com/",".oss-cn-shenzhen-internal.aliyuncs.com/"),init);
 const store=createMaterialOssStore(f.config,privacy.preflight,fetcher),owner=randomUUID(),id=randomUUID();
 const material:Material={id,ownerId:owner,name:"Synthetic image",contentType:"image/png",byteLength:safetyPng.length,md5:createHash("md5").update(safetyPng).digest("hex"),sha256:null,
  objectKey:materialKey(owner,id,"image/png"),publicUrl:"https://app.example/api/ai/materials/"+id+"/public",state:"reserved",storageIdentity:store.storageIdentity};
 return {...f,privacy,store,material};
}
describe("creative material original storage and exact-key cleanup",()=>{
 it("keeps original destination identity across credential rotation and deletes a verified private object",async()=>{
  const s=setup();await s.store.write(s.material,safetyPng,signal());expect(s.objects.has(s.material.objectKey)).toBe(true);
  const rotated=createMaterialOssStore({...s.config,credentials:{accessKeyId:"rotatedSyntheticKey",secretAccessKey:"rotatedSyntheticSecret"}},s.privacy.preflight,s.fetcher);
  expect(rotated.storageIdentity).toBe(s.store.storageIdentity);
  expect(await s.store.removeMaterial({...s.material,state:"revoked"},signal())).toEqual({objectKey:s.material.objectKey,outcome:"absence_observed"});
  expect(s.objects.has(s.material.objectKey)).toBe(false);
 });
 it.each([null,"oss-v1:"+"f".repeat(64)])("rejects missing or different original identity before IO: %s",async identity=>{
  const s=setup();await expect(s.store.sign({...s.material,storageIdentity:identity})).rejects.toThrow();
  await expect(s.store.removeMaterial({...s.material,storageIdentity:identity,state:"revoked"},signal())).rejects.toThrow();expect(s.calls).toEqual([]);
 });
 it.each(["designer-delivery-copies/other","creation-materials/../bad","company-private-assets/other"])("never grants arbitrary key deletion: %s",async key=>{
  const s=setup();await expect(s.store.removeMaterial({...s.material,objectKey:key,state:"revoked"},signal())).rejects.toThrow();expect(s.calls).toEqual([]);
 });
 it("requires revocation before issuing any deletion request",async()=>{
  const s=setup();await expect(s.store.removeMaterial(s.material,signal())).rejects.toMatchObject({code:"MATERIAL_ERASURE_NOT_REVOKED"});expect(s.calls).toEqual([]);
 });
 it.each([{keepDeleted:true},{deleteStatus:200},{versionHeader:true}])("does not accept false deletion success %j",async change=>{
  const s=setup();await s.store.write(s.material,safetyPng,signal());Object.assign(s.controls,change);
  await expect(s.store.removeMaterial({...s.material,state:"revoked"},signal())).rejects.toMatchObject({code:"MATERIAL_ERASURE_UNCONFIRMED"});
 });
});
