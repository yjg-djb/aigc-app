import { createMaterialRepository } from "../../server/storage/postgres/creative-material-repository.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";
import { createDesignerSessionService } from "../../server/candidates/designer-session-service.ts";
import { createAgentAppRuntime } from "../../server/candidates/agent-app-runtime.ts";
import { createDesignerReferenceService } from "../../server/orchestration/designer-reference-service.ts";
import { createPostgresDesignerReferenceRepository } from "../../server/storage/postgres/designer-reference-repository.ts";
import { assertOwnedContentMutationReceipt } from "../../apps/mobile/src/shared/content/ownedContentMutationAuthority.ts";
import { decodeOwnedContentPublication } from "../../apps/mobile/src/shared/content/ownedContentDecoder.ts";
// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema, verifyCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { installContentMutationReceiptSchema } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { createCreativeMaterialService } from "../../server/orchestration/creative-material-service.ts";
import { createCreativeMaterialRoutes } from "../../server/api/routes/creative-material-routes.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { contentFingerprint } from "../../server/context/content-community.ts";
import { sendError } from "../../server/api/http.mjs";
import type { MaterialObjectStore } from "../../server/context/creative-material.ts";

const connection = process.env.MATERIAL_TEST_DATABASE_URL;
if(connection && connection!=="postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app")throw Error("ISOLATED_MATERIAL_DATABASE_REQUIRED");
describe.skipIf(!connection).sequential("material upload and publication PostgreSQL contract", () => {
  let db: ReturnType<typeof createPostgresDatabase>, admin: ReturnType<typeof createPostgresDatabase>;
  let service: ReturnType<typeof createCreativeMaterialService>, content: ReturnType<typeof createPostgresContentRepository>;
  const name="materials_"+randomUUID().replaceAll("-","");
  const owner=randomUUID(), other=randomUUID(), objects=new Map<string,Uint8Array>();
  const bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=","base64");
  const input={name:"相册图",contentType:"image/png",byteLength:bytes.length,md5:createHash("md5").update(bytes).digest("hex")};
  const signal=new AbortController().signal;
  const store:MaterialObjectStore={
    async sign(m){return {url:"https://synthetic.oss-cn-shenzhen.aliyuncs.com/"+m.objectKey,method:"PUT",headers:{},expiresAt:new Date(Date.now()+300000).toISOString()};},
    async read(m){const b=objects.get(m.id);if(!b)throw Error("synthetic object missing");return b;},
    async write(m,b){objects.set(m.id,b);},
    async remove(m){objects.delete(m.id);},
  };
  async function uploaded(){
    const value=await service.reserve(owner,input,randomUUID());objects.set(value.id,bytes);
    return service.complete(owner,value.id,signal);
  }
  beforeAll(async()=>{
    admin=createPostgresDatabase({connectionString:connection!});await admin.query("create database "+name);
    const url=new URL(connection!);url.pathname="/"+name;db=createPostgresDatabase({connectionString:url.toString()});
    await applyPostgresMigrations(db,designerAppRuntimeMigrations);
    await installDesignerGenerationSchema(db);await installCreativeMaterialSchema(db);await installContentMutationReceiptSchema(db);
    content=createPostgresContentRepository(db);
    for(const id of [owner,other])await content.ensurePrincipal({accountId:id,subject:id,issuer:"synthetic",email:null,displayName:"素材测试",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]});
    service=createCreativeMaterialService({repository:createMaterialRepository(db,"https://app.example"),store,privateStorage:{storageIdentity:"synthetic",async read(){return bytes;}},publicBase:"https://app.example"});
  },60000);
  afterAll(async()=>{await db?.close();if(admin){await admin.query("drop database if exists "+name);await admin.close();}});
  it("installs once and rejects guard drift",async()=>{
    await installCreativeMaterialSchema(db);await verifyCreativeMaterialSchema(db);
    await db.query("update creative_material_internal.schema_version set guard_sha256='changed'");
    await expect(verifyCreativeMaterialSchema(db)).rejects.toMatchObject({code:"MATERIAL_SCHEMA_REQUIRED"});
    await db.query("update creative_material_internal.schema_version set guard_sha256=encode(sha256(convert_to(pg_get_functiondef('guard_agent_routed_submission()'::regprocedure),'UTF8')),'hex')");
  });
  it("deduplicates reserve, rejects changed payload and only confirms verified bytes",async()=>{
    const key=randomUUID(),a=await service.reserve(owner,input,key),b=await service.reserve(owner,input,key);expect(a.id).toBe(b.id);
    await expect(service.reserve(owner,{...input,name:"changed"},key)).rejects.toMatchObject({code:"MATERIAL_REQUEST_CONFLICT"});
    await expect(service.preview(owner,a.id)).rejects.toMatchObject({code:"MATERIAL_NOT_AVAILABLE"});
    objects.set(a.id,Buffer.alloc(bytes.length));
    await expect(service.complete(owner,a.id,signal)).rejects.toMatchObject({code:"MATERIAL_CONTENT_MISMATCH"});
    objects.set(a.id,bytes);await service.complete(owner,a.id,signal);
    expect((await service.reserve(owner,input,key)).state).toBe("ready");
    await expect(service.complete(other,a.id,signal)).rejects.toMatchObject({code:"MATERIAL_NOT_AVAILABLE"});
  });
  it("keeps gallery images private, binds an exact draft and makes publishing reviewable and replay-safe",async()=>{
    const m=await uploaded();await expect(service.readPublic(m.id,signal)).rejects.toMatchObject({code:"MATERIAL_NOT_AVAILABLE"});
    const draft={product_id:null,title:"春日创作",payload:{title:"春日创作",story:"上传图片发布",materialIds:[m.id]}},key=randomUUID();
    const saved=await content.saveCreation(owner,draft,key,contentFingerprint(draft));
    assertOwnedContentMutationReceipt({operation:"content-draft-create",input:{title:draft.title,body:draft.payload.story,materialIds:[m.id]}},decodeOwnedContentPublication(saved.item));
    expect(saved.item).toMatchObject({cover_asset_ref:m.publicUrl,publication_status:"draft",publication_version:0});
    const replay=await content.saveCreation(owner,draft,key,contentFingerprint(draft));expect(replay.item).toEqual(saved.item);
    await expect(content.saveCreation(other,draft,randomUUID(),contentFingerprint(draft))).rejects.toMatchObject({code:"MATERIAL_NOT_AVAILABLE"});
    const id=String(saved.item.id), publication={contentKind:"product" as const,title:"春日创作",body:"上传图片发布",coverAssetRef:m.publicUrl,videoAssetRef:null,relatedProductIds:[],expectedVersion:0};
    const publish=await content.publish(owner,id,publication,randomUUID(),contentFingerprint(publication),"allow");
    expect(publish.item).toMatchObject({publication_status:"pending_review"});
    await expect(service.readPublic(m.id,signal)).rejects.toMatchObject({code:"MATERIAL_NOT_AVAILABLE"});
  });
  it("serves an uploaded image publicly only while it is its own owner's current avatar",async()=>{
    const m=await uploaded();
    await expect(service.readPublic(m.id,signal)).rejects.toMatchObject({code:"MATERIAL_NOT_AVAILABLE"});
    // Another account naming the address as its avatar never publishes someone else's private upload.
    await db.query("update profiles set avatar_url=$2 where id=$1::uuid",[other,m.publicUrl]);
    await expect(service.readPublic(m.id,signal)).rejects.toMatchObject({code:"MATERIAL_NOT_AVAILABLE"});
    await db.query("update profiles set avatar_url=$2 where id=$1::uuid",[owner,m.publicUrl]);
    expect(Buffer.from((await service.readPublic(m.id,signal)).bytes)).toEqual(bytes);
    await db.query("update profiles set avatar_url=null where id=any($1::uuid[])",[[owner,other]]);
    await expect(service.readPublic(m.id,signal)).rejects.toMatchObject({code:"MATERIAL_NOT_AVAILABLE"});
  });
  it("IP catalogue requires current platform rights and revocation invalidates already-issued previews",async()=>{
    const m=await uploaded();await expect(service.preview(other,m.id)).rejects.toMatchObject({code:"MATERIAL_NOT_AVAILABLE"});
    await db.query("insert into platform_ip_materials(material_id,title,category,rights_ref,rights_expires_at,enabled) values($1,'平台花纹','图案','synthetic-test-license',clock_timestamp()+interval '1 hour',true)",[m.id]);
    expect((await service.listIp(other)).items).toEqual([{id:m.id,title:"平台花纹",category:"图案"}]);
    const preview=await service.preview(other,m.id),token=new URL(preview.previewUrl).searchParams.get("token")!;
    expect((await service.readPreview(token,signal)).bytes).toEqual(bytes);
    await db.query("update platform_ip_materials set enabled=false where material_id=$1",[m.id]);
    expect((await service.listIp(other)).items).toEqual([]);
    await expect(service.readPreview(token,signal)).rejects.toMatchObject({code:"MATERIAL_NOT_AVAILABLE"});
  });
  it("serves token previews through real HTTP, supports range, and never treats private public-URLs as visible",async()=>{
    const m=await uploaded(), route=createCreativeMaterialRoutes({service,authenticate:async req=>{if(req.headers.authorization!=="Bearer synthetic")throw Object.assign(Error("login"),{statusCode:401});return{accountId:owner};}});
    const server=createServer(async(req,res)=>{try{if(!await route({req,res,url:new URL(req.url!,"http://localhost")})){res.statusCode=404;res.end();}}catch(e){sendError(res,e);}});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    const base="http://127.0.0.1:"+(server.address() as AddressInfo).port;
    try{
      const preview=await fetch(base+new URL(m.previewUrl).pathname+new URL(m.previewUrl).search,{headers:{range:"bytes=0-7"}});
      expect(preview.status).toBe(206);expect(Buffer.from(await preview.arrayBuffer())).toEqual(bytes.subarray(0,8));
      expect(preview.headers.get("cache-control")).toContain("no-store");
      const previewPath=new URL(m.previewUrl).pathname+new URL(m.previewUrl).search;
      const tail=await fetch(base+previewPath,{headers:{range:"bytes=-8"}});
      expect(tail.status).toBe(206);expect(Buffer.from(await tail.arrayBuffer())).toEqual(bytes.subarray(-8));
      const oversizedEnd=await fetch(base+previewPath,{headers:{range:"bytes=0-999999"}});
      expect(oversizedEnd.status).toBe(206);expect(Buffer.from(await oversizedEnd.arrayBuffer())).toEqual(bytes);
      const head=await fetch(base+previewPath,{method:"HEAD"});
      expect(head.status).toBe(200);expect(head.headers.get("content-length")).toBe(String(bytes.length));expect(await head.text()).toBe("");
      expect((await fetch(base+previewPath,{headers:{range:"bytes=999999-"}})).status).toBe(416);
      expect((await fetch(base+previewPath,{headers:{range:"bytes=-0"}})).status).toBe(416);

      expect((await fetch(base+"/api/ai/materials/"+m.id+"/public")).status).toBe(404);
      expect((await fetch(base+"/api/ai/materials/ip")).status).toBe(401);
      expect((await fetch(base+"/api/ai/materials/ip",{headers:{authorization:"Bearer synthetic"}})).status).toBe(200);
    }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
  });

  it("carries uploaded references through durable AI dispatch and imports the confirmed work for a private publishing draft",async()=>{
    const h=await agentAppFixture(db);
    try{
      const materials=createCreativeMaterialService({repository:createMaterialRepository(db,"https://app.example"),store,privateStorage:h.object.storage,publicBase:"https://app.example"});
      const ids:string[]=[];
      for(let n=0;n<3;n++){
        const reserved=await materials.reserve(h.userId,input,randomUUID());objects.set(reserved.id,bytes);
        ids.push((await materials.complete(h.userId,reserved.id,signal)).id);
      }
      const designer=createDesignerSessionService(db,h.policies.creative,{materialsEnabled:true,generationEnabled:true,
        engine:{guideConfigured:true,guideProvider:"synthetic",guideModel:"test",guide:async()=>designerGuide()},
        allowance:{id:randomUUID(),maximumCalls:5,dailyUserLimit:5,expiresAt:new Date(Date.now()+3600000).toISOString()}});
      const session=(await designer.create(h.userId,{idempotencyKey:randomUUID(),template:{id:"ski-template",title:"夹克",productType:"服装"},attributes:{}})).item;
      await designer.turn(h.userId,session.id,{idempotencyKey:randomUUID(),expectedVersion:1,message:"把参考图中的花纹用于夹克",attributes:{},referenceMaterialIds:ids});
      await designer.runOnce();
      const generation=randomUUID();
      await designer.generate(h.userId,session.id,{idempotencyKey:generation,expectedVersion:2,expectedPriceVersion:h.policies.creative.priceVersion});
      const refs=createDesignerReferenceService({repository:createPostgresDesignerReferenceRepository(db),storage:h.object.storage,materialStore:store,
        catalog:async()=>{throw Error("local template needs no catalog download");},origin:"https://app.example",ttlMs:60000});
      const runtime=createAgentAppRuntime({...h.runtimeOptions(),materials,designerReferences:refs});
      await runtime.scheduler.runOnce();
      expect(h.creative.createTask).toHaveBeenCalledTimes(1);
      expect(h.creative.createTask.mock.calls[0]![1]).toMatchObject({creative:{images:expect.any(Array)},image:{reference_images:expect.any(Array)}});
      const request=h.creative.createTask.mock.calls[0]![1] as {image:{reference_images:string[]}};
      expect(request.image.reference_images).toHaveLength(3);
      expect((await materials.works(h.userId)).items).toHaveLength(0);
      const task=await runtime.service.get(h.userId,generation);expect(task.state).toBe("completed");
      await runtime.service.confirm(h.userId,generation,{...task.design!,idempotencyKey:randomUUID()});
      expect((await materials.works(h.userId)).items.map(v=>v.id)).toContain(generation);
      const key=randomUUID(), imported=await materials.importWork(h.userId,generation,key,signal);
      expect((await materials.importWork(h.userId,generation,key,signal)).id).toBe(imported.id);
      await expect(materials.importWork(h.foreign,generation,randomUUID(),signal)).rejects.toMatchObject({code:"MATERIAL_WORK_NOT_FOUND"});
      await expect(materials.readPublic(imported.id,signal)).rejects.toMatchObject({code:"MATERIAL_NOT_AVAILABLE"});
    }finally{await h.close();}
  });

  it("removes a deleted account's revoked material files, then the records; others are untouched",async()=>{
    const gone=randomUUID();
    await content.ensurePrincipal({accountId:gone,subject:gone,issuer:"synthetic",email:null,displayName:"注销测试",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]});
    const reserved=await service.reserve(gone,input,randomUUID());objects.set(reserved.id,bytes);await service.complete(gone,reserved.id,signal);
    const kept=await uploaded();
    // What the account deletion executor leaves behind.
    await db.query("update creative_materials set state='revoked' where owner_id=$1",[gone]);
    await db.query("update profiles set account_status='deleted' where id=$1",[gone]);
    await service.prune();
    expect(objects.has(reserved.id)).toBe(false);
    expect((await db.query("select count(*)::int n from creative_materials where owner_id=$1",[gone])).rows[0]?.n).toBe(0);
    expect(objects.has(kept.id)).toBe(true);
    expect((await db.query("select state from creative_materials where id=$1",[kept.id])).rows[0]?.state).toBe("ready");
    await service.prune();  // Nothing left to do; idempotent.
  });
});
