import assert from "node:assert/strict";
import {createHash,randomBytes,randomUUID} from "node:crypto";
import {createServer} from "node:http";
import {once} from "node:events";
import type {AddressInfo} from "node:net";
import type {Database} from "../../server/core/database.ts";
import type {AgentAppClaim} from "../../server/context/agent-app-task.ts";
import {materialKey} from "../../server/context/creative-material.ts";
import {sendError} from "../../server/api/http.mjs";
import {createCreativeMaterialRoutes} from "../../server/api/routes/creative-material-routes.ts";
import {withAgentExecutionLease} from "../../server/candidates/agent-execution-lease.ts";
import {createCreativeMaterialService} from "../../server/orchestration/creative-material-service.ts";
import {createMaterialRepository} from "../../server/storage/postgres/creative-material-repository.ts";
const origin="https://synthetic.invalid";
export async function seedPersonalVehicle(admin:Database,ownerId:string){
  const bytes=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),randomBytes(32)]);
  const id=randomUUID(),sha256=createHash("sha256").update(bytes).digest("hex"),key=materialKey(ownerId,id,"image/png");
  await admin.query(`insert into public.creative_materials(id,owner_id,name,content_type,byte_length,md5,sha256,object_key,idempotency_key,fingerprint,public_url,state)
    values($1,$2,'Local personal vehicle','image/png',$3,$4,$5,$6,$1,'fixture',$7,'ready')`,[id,ownerId,bytes.length,createHash("md5").update(bytes).digest("hex"),sha256,key,origin+"/api/ai/materials/"+id+"/public"]);
  return {id,ownerId,bytes,sha256,revision:sha256,key};
}
type Asset=Awaited<ReturnType<typeof seedPersonalVehicle>>;
export function personalVehiclePreviewPort(db:Database,asset:Asset,onRead?:()=>Promise<void>){
  const unused=async():Promise<never>=>{throw Error("Unexpected external object operation");};
  return createCreativeMaterialService({repository:createMaterialRepository(db,origin),publicBase:origin,privateStorage:{read:unused},
    store:{sign:unused,write:unused,remove:unused,async read(m){assert.equal(m.id,asset.id);assert.equal(m.ownerId,asset.ownerId);assert.equal(m.objectKey,asset.key);assert.equal(m.sha256,asset.sha256);await onRead?.();return asset.bytes;}}});
}
export async function assertPersonalVehiclePreview({admin,web,worker,claim,asset,otherUserId}:{admin:Database;web:Database;worker:Database;claim:AgentAppClaim;asset:Asset;otherUserId:string}){
  const owner=asset.ownerId,app=personalVehiclePreviewPort(web,asset),job=personalVehiclePreviewPort(worker,asset),other=await seedPersonalVehicle(admin,owner);
  const count=async()=>(await admin.query<{n:number}>("select count(*)::int n from creative_material_previews where material_id=any($1::uuid[])",[[asset.id,other.id]])).rows[0]!.n;
  const old=await count();
  await assert.rejects(app.preview(otherUserId,asset.id),{code:"MATERIAL_NOT_AVAILABLE"});
  await assert.rejects(job.preview(owner,asset.id),/AGENT_EXECUTION_LEASE_REQUIRED/);
  await withAgentExecutionLease({...claim,fence:{...claim.fence,attemptCount:claim.fence.attemptCount+1}},()=>assert.rejects(job.preview(owner,asset.id),/Wrong agent job|lease/));
  await withAgentExecutionLease(claim,()=>assert.rejects(job.preview(owner,other.id),{code:"MATERIAL_NOT_AVAILABLE"}));
  assert.equal(await count(),old);
  const mine=await app.preview(owner,asset.id);
  const signed=await withAgentExecutionLease(claim,()=>job.preview(owner,asset.id));
  for(const grant of [mine,signed]){
    const t=new URL(grant.previewUrl).searchParams.get("token")!;
    const hash=createHash("sha256").update(t).digest("hex");
    const row=(await admin.query<{expiry:Date;owner_id:string;material_id:string}>("select expires_at expiry,owner_id,material_id from creative_material_previews where token_sha256=$1",[hash])).rows[0]!;
    assert.equal(row.owner_id,owner);assert.equal(row.material_id,asset.id);assert.equal(row.expiry.toISOString(),grant.previewExpiresAt);
  }
  await assert.rejects(web.query("select * from public.creative_material_previews limit 0"),{code:"42501"});
  await assert.rejects(worker.query("select * from public.creative_materials limit 0"),{code:"42501"});
  const route=createCreativeMaterialRoutes({authenticate:async()=>{throw Object.assign(Error("authentication required"),{statusCode:401});},service:app});
  const server=createServer(async(req,res)=>{try{if(!await route({req,res,url:new URL(req.url!,origin)}))res.writeHead(404).end();}catch(e){sendError(res,e);}});
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const address="http://127.0.0.1:"+(server.address() as AddressInfo).port;
  try{
    const grant=new URL(signed.previewUrl),req=()=>fetch(address+grant.pathname+grant.search);
    const one=await req();assert.equal(one.status,200);assert.deepEqual(Buffer.from(await one.arrayBuffer()),asset.bytes);assert.equal(one.headers.get("cache-control"),"private, no-store");
    assert.equal((await fetch(address+grant.pathname+"?token="+randomBytes(32).toString("base64url"))).status,404);
    await admin.query("update creative_material_previews set expires_at=clock_timestamp()-interval '1 second' where material_id=$1",[asset.id]);
    assert.equal((await req()).status,404);
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
  const clipped=personalVehiclePreviewPort(web,other,async()=>{await admin.query("update public.creative_materials set state='revoked' where id=$1",[other.id]);});
  const revoke=await clipped.preview(owner,other.id),token=new URL(revoke.previewUrl).searchParams.get("token")!;
  await assert.rejects(clipped.readPreview(token,AbortSignal.timeout(3000)),{code:"MATERIAL_PREVIEW_EXPIRED"});
}

