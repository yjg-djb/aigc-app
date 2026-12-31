// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, writeFile, rm, unlink } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { createCreativeMaterialRoutes } from "../../server/api/routes/creative-material-routes.ts";
import { publicEdition, negotiateMedia } from "../../server/api/routes/public-media-edition.ts";

const sha=(value:string)=>createHash("sha256").update(value).digest("hex");
const tag=(s:string)=>'"sha256-'+sha(s)+'"';
describe("pinned production public edition",()=>{
  it("negotiates qualities, wildcards, exact exclusions and non-image requests",()=>{
    for (const [accept,key] of [
      ["*/*","jpg"],["image/*","jpg"],["image/avif,image/webp,image/*,*/*;q=0.8","webp"],
      ["image/png","png"],["image/webp;q=.5,image/jpeg","jpg"],
      ["image/webp;q=0,*/*","jpg"],["image/jpeg;q=0,image/*","png"],
      ["application/json",undefined],["image/*;q=0,*/*",undefined]
    ] as const) expect(negotiateMedia(accept,false)).toBe(key);
    expect(negotiateMedia("video/mp4",true)).toBe("mp4");
    expect(negotiateMedia("video/mp4;q=0,*/*",true)).toBeUndefined();
  });
  it("checks visibility before every hit and after reads, separates private bytes, and supports immediate rollback",async()=>{
    const id=randomUUID(),dir=await mkdtemp(join(tmpdir(),"edition-"));
    const original=sha("original");
    const row={original,size:8,type:"image/png",formats:{webp:{size:4,hash:sha("WEBP")},jpg:{size:4,hash:sha("JPEG")}}};
    const index=JSON.stringify({[id]:row});
    const put=(name:string,data:string)=>writeFile(join(dir,name),data);
    await Promise.all([put("manifest.json",index), put("enabled",sha(index)),put(original+".webp","WEBP"),put(original+".jpg","JPEG")]);
    let checks=0, cutoff=Infinity, origins=0;
    const service={
      publicMetadata:async()=>{
        if(++checks>cutoff) throw Object.assign(Error("hidden"),{statusCode:404});
        return {byteLength:8,contentType:"image/png",etag:tag("original")};
      },
      readPublic:async()=>{origins++;return {bytes:Buffer.from("original"),contentType:"image/png",etag:tag("original")};},
      readPreview:async()=>({bytes:Buffer.from("private"),contentType:"image/png"}),
      listIp:async()=>[],works:async()=>[],reserve:async()=>null,importWork:async()=>null,complete:async()=>null,preview:async()=>null
    };
    const route=createCreativeMaterialRoutes({service,edition:publicEdition(pathToFileURL(dir+sep)),authenticate:async()=>{throw Error("auth");}});
    const server=createServer((req,res)=>{
      route({req,res,url:new URL(req.url!,"http://localhost")}).catch(error=>{res.statusCode=error.statusCode??500;res.end();});
    }).listen(0,"127.0.0.1");
    try {
      await once(server,"listening");
      const addr=server.address();
      if(!addr||typeof addr==="string") throw Error("listener");
      const base="http://127.0.0.1:"+addr.port+"/api/ai/materials/";
      const get=(headers:Record<string,string>={},method="GET")=>fetch(base+id+"/public",{method,headers:{Accept:"image/webp",...headers}});
      const h=await get({},"HEAD");
      expect(h.headers.get("content-length")).toBe("4");
      expect(h.headers.get("etag")).toBe(tag("WEBP"));
      expect(h.headers.get("vary")).toBe("Accept");
      expect(checks).toBe(1);
      const part=await get({Range:"bytes=1-2","If-Range":tag("WEBP")});
      expect(part.status).toBe(206);
      expect(await part.text()).toBe("EB");
      expect((await get({"If-None-Match":tag("WEBP")})).status).toBe(304);
      const jpg=await get({Accept:"image/jpeg","If-None-Match":tag("WEBP")});
      expect(jpg.headers.get("etag")).toBe(tag("JPEG"));
      expect(await jpg.text()).toBe("JPEG");
      expect((await get({Accept:"text/plain"})).status).toBe(406);
      expect((await get({"X-IDO-Media-Version":tag("JPEG")})).status).toBe(503);
      expect(origins).toBe(0);
      const p=await fetch(base+"preview?token=test",{headers:{Accept:"image/webp"}});
      expect(p.headers.get("cache-control")).toBe("private, no-store");
      expect(await p.text()).toBe("private");
      const auth=await get({Cookie:"id=example"});
      expect(auth.headers.get("cache-control")).toBe("private, no-store");
      expect(await auth.text()).toBe("original");
      expect(await (await get({Accept:"image/png"})).text()).toBe("original");
      cutoff=checks+1;
      expect((await get()).status).toBe(404);
      for(const method of ["GET","HEAD"]){
        const denied=await get({Range:"bytes=0-1","If-None-Match":tag("WEBP")},method);
        expect(denied.status).toBe(404);
        expect(denied.headers.get("cache-control")).toBe("private, no-store");
        expect(denied.headers.has("etag")).toBe(false);
      }
      cutoff=Infinity;
      await put(original+".webp","oops");
      expect((await get()).status).toBe(500);
      await unlink(join(dir,"enabled"));
      expect(await (await get()).text()).toBe("original");
    } finally {
      server.closeAllConnections();server.close();
      await rm(dir,{recursive:true,force:true});
    }
  });
});
