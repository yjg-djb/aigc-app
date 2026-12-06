import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,randomUUID,sign} from "node:crypto";
import {createServer} from "node:http";
import type {AddressInfo} from "node:net";
import {once} from "node:events";
import type {Database} from "../../server/core/database.ts";
import {createMaterialOssStore} from "../../server/engines/creative-material-oss.ts";
import {createJwtIdentityProvider} from "../../server/engines/identity-provider.ts";
import {createCreativeMaterialRoutes} from "../../server/api/routes/creative-material-routes.ts";
import {sendError} from "../../server/api/http.mjs";
import {createCreativeMaterialService} from "../../server/orchestration/creative-material-service.ts";
import {createMaterialRepository} from "../../server/storage/postgres/creative-material-repository.ts";

export async function checkPersonalPhotoUpload(admin:Database,web:Database,ownerId:string,other:string){
  const bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=","base64");
  const file={name:"My car image.png",contentType:"image/png",byteLength:bytes.length,md5:createHash("md5").update(bytes).digest("hex")};
  const keys=generateKeyPairSync("rsa",{modulusLength:2048}),issuer="https://fixture.invalid/realms/consumer",aud="probe";
  const identity=createJwtIdentityProvider({issuer,audience:aud,fetch:async()=>Response.json({keys:[{...keys.publicKey.export({format:"jwk"}),kid:"test",alg:"RS256",use:"sig"}]})});
  const b64=(obj:unknown)=>Buffer.from(JSON.stringify(obj)).toString("base64url");
  const bearer=(who:string)=>{const n=Math.floor(Date.now()/1000),s=b64({alg:"RS256",kid:"test"})+"."+b64({sub:who,aud,iss:issuer,iat:n,exp:n+60});return "Bearer "+s+"."+sign("RSA-SHA256",Buffer.from(s),keys.privateKey).toString("base64url");};
  let valid=false,readCount=0;
  const transport:typeof fetch=async(address,opts)=>{assert.equal(opts?.method,"GET");const u=new URL(String(address));assert.equal(u.hostname,"local-bucket.oss-cn-shenzhen.aliyuncs.com");assert(u.pathname.startsWith("/creation-materials/"+ownerId+"/"));readCount++;
    const data=valid?bytes:Buffer.alloc(bytes.length);return new Response(data,{status:200,headers:{"content-length":String(data.length),"content-type":"image/png","x-oss-server-side-encryption":"AES256","cache-control":"private, no-store"}});};
  const store=createMaterialOssStore({provider:"aliyun-oss",region:"cn-shenzhen",bucket:"local-bucket",internal:false,expectedBucketOwner:"001122",credentials:{accessKeyId:"fixtureLocalOnly",secretAccessKey:"a".repeat(40)},timeoutMs:3000},async()=>{},transport);
  const service=createCreativeMaterialService({repository:createMaterialRepository(web,"https://synthetic.invalid"),publicBase:"https://synthetic.invalid",store,privateStorage:{async read(){throw Error("Unexpected private asset");}}});
  const route=createCreativeMaterialRoutes({authenticate:req=>identity.authenticate(req.headers.authorization),service});
  const host=createServer(async(req,res)=>{try{if(!await route({req,res,url:new URL(req.url!,"https://synthetic.invalid")}))res.writeHead(404).end();}catch(err){sendError(res,err);}});
  host.listen(0,"127.0.0.1");await once(host,"listening");const base="http://127.0.0.1:"+(host.address() as AddressInfo).port+"/api/ai/materials";
  const post=async(path:string,actor:string|null,body:unknown,key:string)=>{const r=await fetch(base+path,{method:"POST",headers:{...(actor?{Authorization:bearer(actor)}:{}),"Content-Type":"application/json","Idempotency-Key":key},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
  try{
    const key=randomUUID();
    assert.equal((await post("/uploads",null,file,key)).status,401);
    const reserve=(name=file.name)=>post("/uploads",ownerId,{...file,name},key);
    const [first,repeat]=await Promise.all([reserve(),reserve()]);
    assert.equal(first.status,200,JSON.stringify(first));assert.equal(repeat.status,200);assert.equal(first.body.id,repeat.body.id);assert.equal(first.body.state,"reserved");
    assert.equal(first.body.upload.method,"PUT");assert.equal(first.body.upload.headers["x-oss-object-acl"],"private");assert.equal(first.body.upload.headers["x-oss-forbid-overwrite"],"true");assert.equal(first.body.upload.headers["x-oss-server-side-encryption"],"AES256");
    assert.equal((await reserve("different image")).status,409);assert.equal((await post("/uploads",ownerId,{...file,byteLength:8388609},randomUUID())).status,400);
    const id=first.body.id;const finish=(actor:string)=>post("/"+id+"/complete",actor,{},randomUUID());
    assert.equal((await finish(other)).status,404);assert.equal(readCount,0);
    assert.equal((await finish(ownerId)).status,422);valid=true;
    const completed=await finish(ownerId);assert.equal(completed.status,200,JSON.stringify(completed));assert.equal(completed.body.id,id);
    const again=await reserve();assert.equal(again.status,200);assert.equal(again.body.state,"ready");assert.equal(again.body.material.id,id);
    const raw=(await admin.query<{owner_id:string;sha256:string;state:string}>("select owner_id,sha256,state from public.creative_materials where id=$1",[id])).rows[0];
    assert.deepEqual(raw,{owner_id:ownerId,sha256:createHash("sha256").update(bytes).digest("hex"),state:"ready"});
    if(web!==admin){
      await assert.rejects(web.query("select * from public.creative_materials limit 0"),{code:"42501"});
      await assert.rejects(web.query("update public.creative_materials set state='ready' where false"),{code:"42501"});
      const tag=randomUUID();
      const fixtures=async(count:number,size:number)=>{
        await admin.query(`insert into creative_materials(id,owner_id,name,content_type,byte_length,md5,object_key,idempotency_key,fingerprint,public_url)
          select id,$1::uuid,'Quota fixture','image/png',$3,repeat('a',32),'creation-materials/'||$1::uuid::text||'/'||id::text||'.png',id,$4,'https://synthetic.invalid/api/ai/materials/'||id::text||'/public'
          from(select gen_random_uuid() id from generate_series(1,$2::integer)) q`,[ownerId,count,size,tag]);
      };
      const clear=()=>admin.query("delete from creative_materials where owner_id=$1 and fingerprint=$2",[ownerId,tag]);
      try{
        const count=(await admin.query<{n:number}>("select count(*)::int n from creative_materials where owner_id=$1 and created_at>clock_timestamp()-interval '1 day'",[ownerId])).rows[0]!.n;
        assert(count<40);await fixtures(40-count,16);
        assert.equal((await post("/uploads",ownerId,file,randomUUID())).status,429);
        await clear();await fixtures(25,8388608);
        assert.equal((await post("/uploads",ownerId,file,randomUUID())).status,429);
      }finally{await clear();}
    }
    return "passed";
  }finally{host.closeAllConnections();await new Promise<void>(done=>host.close(()=>done()));}
}

