import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { decodePublicContent } from "../../apps/mobile/src/shared/content/publicContentDecoder.ts";
const m=JSON.parse(await readFile(new URL("./manifest.json",import.meta.url),"utf8"));
const origin="https://staging.fcztcx.com";
const get=(path,headers={})=>fetch(origin+path,{headers,redirect:"error",signal:AbortSignal.timeout(20000)});
const detail=await get("/mobile-candidate/app-api/api/content/creations/"+m.ids.creation);
assert.equal(detail.status,200,"Video has not been published");
const item=decodePublicContent(await detail.json());
assert.equal(item.kind,"video");assert.equal(item.videoUrl,m.videoUrl);assert.deepEqual(item.relatedProductIds,[m.productId]);
const feed=await get("/mobile-candidate/app-api/api/content/feed?limit=20");assert.equal(feed.status,200);
assert.ok((await feed.json()).items.some(item=>item.id===m.ids.creation),"New video not in first feed page");
for(const file of m.files){
 const result=await get(m.deployment.base+file.name);assert.equal(result.status,200);
 assert.equal(result.headers.get("content-type")?.split(";")[0],file.name.endsWith(".mp4")?"video/mp4":"image/jpeg");
 const bytes=Buffer.from(await result.arrayBuffer());assert.equal(bytes.length,file.bytes);
 assert.equal(createHash("sha256").update(bytes).digest("hex"),file.sha256);
 if(file.name.endsWith(".mp4")){
  const range=await get(m.deployment.base+file.name,{Range:"bytes=0-127"});assert.equal(range.status,206);
  assert.equal(range.headers.get("content-range"),`bytes 0-127/${file.bytes}`);
  assert.deepEqual(Buffer.from(await range.arrayBuffer()),bytes.subarray(0,128));
 }
}
console.log(JSON.stringify({status:"public-video-verified",creationId:item.id,productId:m.productId,range:true,sha256:true,appPlayback:"requires enabled native player and real-device acceptance"}));
