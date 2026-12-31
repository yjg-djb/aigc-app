// @vitest-environment node
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID, createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { publicCreation } from "../../server/storage/postgres/content-community-repository.ts";
import { decodePublicContentFeed } from "../../apps/mobile/src/shared/content/publicContentDecoder.ts";
import { createCreativeMaterialRoutes } from "../../server/api/routes/creative-material-routes.ts";
import { createCreativeMaterialService } from "../../server/orchestration/creative-material-service.ts";
import type { MaterialRepository, MaterialObjectStore } from "../../server/context/creative-material.ts";
import type { PrivateResultReader } from "../../server/context/ai-private-result.ts";

describe("public media and older feed readers",()=>{
  it("returns a single exact caption prefix for all clients without exposing draft titles",()=>{
    const row={id:randomUUID(),user_id:randomUUID(),published_at:new Date(),title:"草稿私有标题",public_body:"春日印花。第二句",publication_version:1};
    for(const public_title of ["",null,"   ","未命名作品"]){
      for(const public_body of [row.public_body,"🌸".repeat(46),"  春日印花\n夏夜","令  人心动！第二句"]){
        const page={items:[publicCreation({...row,public_title,public_body})],next_cursor:null};
        const item=decodePublicContentFeed(page).items[0]!;
        expect(item.body.startsWith(item.title)).toBe(true);
        expect(item.title).not.toMatch(/…|\.\.\.|\uFFFD/u);
        expect(Array.from(item.title).length).toBeLessThanOrEqual(36);
      }
      expect(publicCreation({...row,public_title}).title).toBe("春日印花");
      expect(publicCreation({...row,public_title,public_body:" \n "}).title).toBe("作品分享");
    }
    expect(publicCreation({...row,public_title:"原题"}).title).toBe("原题");
  });
  it("checks publication before HEAD and 304, after full reads, and separates previews",async()=>{
    const bytes=Buffer.from("abcdefghijklmnopqrstuvwxyz");
    const id=randomUUID(),sha256=createHash("sha256").update(bytes).digest("hex");
    const m={id,contentType:"image/png",state:"ready",byteLength:bytes.length,sha256};
    let publicNow=true,withdraw=false,reads=0,checks=0;
    const repository={isPublic:async()=>{checks++;if(!publicNow)throw Error("hidden");return m;},readPreview:async()=>m} as unknown as MaterialRepository;
    const store={read:async()=>{reads++;if(withdraw)publicNow=false;return bytes;}} as unknown as MaterialObjectStore;
    const service=createCreativeMaterialService({repository,store,privateStorage:{} as PrivateResultReader,publicBase:"https://api.fcztcx.com/app-api"});
    const route=createCreativeMaterialRoutes({authenticate:async()=>{throw Error("unauthorized");},service});
    const server=createServer((req,res)=>{
      route({req,res,url:new URL(req.url!,"http://localhost")}).catch(()=>{res.statusCode=404;res.end();});
    }).listen(0,"127.0.0.1");
    await once(server,"listening");
    try{
      const address=server.address();
      if(!address||typeof address==="string")throw Error("invalid listener");
      const base="http://127.0.0.1:"+address.port+"/api/ai/materials/";
      const url=base+id+"/public";
      const head=await fetch(url,{method:"HEAD"});
      const etag='"sha256-'+sha256+'"';
      expect(head.headers.get("etag")).toBe(etag);
      expect(head.headers.get("content-length")).toBe("26");
      expect(head.headers.get("cache-control")).toBe("public, max-age=86400");
      expect([checks,reads]).toEqual([1,0]);
      const part=await fetch(url,{headers:{Range:"bytes=2-7"}});
      expect(part.status).toBe(206);expect(part.headers.get("content-range")).toBe("bytes 2-7/26");
      expect(await part.text()).toBe("cdefgh");expect([checks,reads]).toEqual([3,1]);
      expect((await fetch(url,{headers:{"If-None-Match":"W/"+etag}})).status).toBe(304);
      expect((await fetch(url,{headers:{"If-Range":'"other"',Range:"bytes=0-2"}})).status).toBe(200);
      const deniedRange=await fetch(url,{headers:{Range:"bytes=99-"}});
      expect(deniedRange.status).toBe(416);
      for(const response of [deniedRange,await fetch(url,{headers:{Cookie:"session=example"}}),
        await fetch(base+"preview?token="+"a".repeat(43)),await fetch(base+"ip")]){
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        expect(response.headers.has("etag")).toBe(false);
      }
      withdraw=true;expect((await fetch(url)).status).toBe(404);
      expect((await fetch(url,{method:"HEAD",headers:{"If-None-Match":etag}})).status).toBe(404);
    }finally{server.closeAllConnections();server.close()}
  });
});
