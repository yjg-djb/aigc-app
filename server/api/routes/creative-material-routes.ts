import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, send } from "../http.mjs";
import { publicEdition } from "./public-media-edition.ts";
const materialError=(code:string,statusCode=409)=>Object.assign(Error("素材暂不可用，请重新选择或重试"),{code:"MATERIAL_"+code,statusCode,expose:true});
interface MaterialHttpService {
  publicMetadata?(id:string):Promise<{byteLength:number;contentType:string;etag:string}>;
  readPublic(id:string,signal:AbortSignal):Promise<{bytes:Uint8Array;contentType:string;etag?:string}>;
  readPreview(token:string,signal:AbortSignal):Promise<{bytes:Uint8Array;contentType:string}>;
  listIp(owner:string):Promise<unknown>;
  works(owner:string):Promise<unknown>;
  reserve(owner:string,body:unknown,key:string):Promise<unknown>;
  importWork(owner:string,id:string,key:string,signal:AbortSignal):Promise<unknown>;
  complete(owner:string,id:string,signal:AbortSignal):Promise<unknown>;
  preview(owner:string,id:string):Promise<unknown>;
}

export function createCreativeMaterialRoutes(options: {
  authenticate(req: IncomingMessage): Promise<{ accountId: string }>;
  service?: MaterialHttpService;
  edition?: ReturnType<typeof publicEdition>;
}) {
  const edition=options.edition ?? publicEdition();
  return async ({req,res,url}:{req:IncomingMessage;res:ServerResponse;url:URL}) => {
    if (!url.pathname.startsWith("/api/ai/materials")) return false;
    res.setHeader("Cache-Control","private, no-store");res.setHeader("Referrer-Policy","no-referrer");res.setHeader("X-Content-Type-Options","nosniff");
    const controller=new AbortController(),stop=()=>controller.abort();
    req.once("aborted",stop);res.once("close",stop);
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(120000)]);
    try {
      const service=options.service;if(!service)throw materialError("NOT_CONFIGURED",503);
      const asset=url.pathname.match(/^\/api\/ai\/materials\/([a-f0-9-]{36})\/(public|complete|preview)$/u);
      if((req.method==="GET"||req.method==="HEAD")&&(url.pathname==="/api/ai/materials/preview"||asset?.[2]==="public")){
        if(asset?!!url.search:[...url.searchParams.keys()].join(",")!=="token")throw materialError("INPUT_INVALID",400);
        const anonymous=!req.headers.authorization && !req.headers.cookie && !req.headers["x-ido-identity-scope"]
          && req.headers["x-ido-media-private"]!=="1";
        const variant=asset && anonymous && service.publicMetadata
          ? await edition(asset[1]!,req.headers.accept,req.method==="HEAD",signal,
              ()=>service.publicMetadata!(asset[1]!),()=>res.setHeader("Vary","Accept"))
          : undefined;
        if(variant==="unacceptable"){res.statusCode=406;res.end();return true;}
        const file=variant ?? (asset
          ? req.method==="HEAD" && service.publicMetadata
            ? await service.publicMetadata(asset[1]!)
            : await service.readPublic(asset[1]!,signal)
          : await service.readPreview(url.searchParams.get("token")??"",signal));
        signal.throwIfAborted();res.setHeader("Content-Type",file.contentType);res.setHeader("Accept-Ranges","bytes");
        const length="bytes" in file ? file.bytes.byteLength : file.byteLength;
        const etag=asset && "etag" in file && typeof file.etag==="string" &&
          anonymous ? file.etag : undefined;
        if(asset && req.headers["x-ido-media-version"] && req.headers["x-ido-media-version"]!==etag)
          throw materialError("CONTENT_MISMATCH",503);
        function cachePublic() {
          if (!etag) return;
          res.setHeader("ETag",etag);
          res.setHeader("Cache-Control","public, max-age=86400");
        }
        if (etag && req.headers["if-none-match"]?.split(",").some(value=>{
          const tag=value.trim();
          return tag==="*" || tag===etag || tag==="W/"+etag;
        })) {
          cachePublic();res.statusCode=304;res.end();return true;
        }
        const range=req.headers["if-range"] && req.headers["if-range"]!==etag ? undefined : req.headers.range;
        if(range){
          const match=/^bytes=(\d*)-(\d*)$/u.exec(range);
          const suffix=!!match&&!match[1]&&!!match[2],amount=Number(match?.[2]);
          const start=suffix?Math.max(0,length-amount):Number(match?.[1]);
          const requestedEnd=suffix?length-1:match?.[2]?Number(match[2]):length-1;
          const end=Math.min(requestedEnd,length-1);
          if(!match||(!match[1]&&!match[2])||suffix&&(!Number.isSafeInteger(amount)||amount<=0)
            ||!Number.isSafeInteger(start)||!Number.isSafeInteger(requestedEnd)||start>end||start>=length){
            res.statusCode=416;res.setHeader("Content-Range",`bytes */${length}`);res.end();return true;
          }
          cachePublic();res.statusCode=206;res.setHeader("Content-Range",`bytes ${start}-${end}/${length}`);
          res.setHeader("Content-Length",end-start+1);res.end(req.method==="HEAD"||!("bytes" in file)?undefined:file.bytes.subarray(start,end+1));return true;
        }
        cachePublic();res.statusCode=200;res.setHeader("Content-Length",length);
        res.end(req.method==="HEAD"||!("bytes" in file)?undefined:file.bytes);return true;
      }
      if(url.search)throw materialError("INPUT_INVALID",400);
      const owner=(await options.authenticate(req)).accountId;
      if(req.method==="GET"&&url.pathname==="/api/ai/materials/ip"){send(res,200,await service.listIp(owner));return true;}
      if(req.method==="GET"&&url.pathname==="/api/ai/materials/works"){send(res,200,await service.works(owner));return true;}
      if(req.method==="POST"&&url.pathname==="/api/ai/materials/uploads"){
        send(res,200,await service.reserve(owner,await readJsonBody(req,4096),String(req.headers["idempotency-key"]??"")));return true;
      }
      const work=url.pathname.match(/^\/api\/ai\/materials\/works\/([a-f0-9-]{36})$/u);
      if(req.method==="POST"&&work){send(res,200,await service.importWork(owner,work[1]!,String(req.headers["idempotency-key"]??""),signal));return true;}
      if(req.method==="POST"&&asset?.[2]==="complete"){send(res,200,await service.complete(owner,asset[1]!,signal));return true;}
      if(req.method==="GET"&&asset?.[2]==="preview"){send(res,200,await service.preview(owner,asset[1]!));return true;}
      return false;
    } finally {req.removeListener("aborted",stop);res.removeListener("close",stop);}
  };
}
