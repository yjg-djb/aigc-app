import type { IncomingMessage, ServerResponse } from "node:http";

export function createDisplayVehicleRoutes(options: {
  authenticate(req:IncomingMessage):Promise<{accountId:string}>;
  catalog:{ content():{ readonly bytes:Uint8Array; readonly contentType:string }; personal(owner:string,id:string):Promise<unknown>; platform(owner:string):Promise<unknown> };
  preflight():Promise<void>;
}) {
  return async ({req,res,url}:{req:IncomingMessage;res:ServerResponse;url:URL}) => {
    const item=/^\/api\/ai\/display-vehicles\/([0-9a-f-]{36})$/u.exec(url.pathname);
    const content=url.pathname==="/api/ai/display-vehicles/platform-v1/content";
    if(req.method!=="GET"||!(content||item||url.pathname==="/api/ai/display-vehicles"))return false;
    if(url.search)throw Object.assign(new Error("车辆图片不可用"),{code:"AI_DISPLAY_VEHICLE_UNAVAILABLE",statusCode:404,expose:true});
    res.setHeader("X-Content-Type-Options","nosniff");
    if(content){
      const image=options.catalog.content();res.setHeader("Cache-Control","public, max-age=31536000, immutable");
      res.setHeader("Content-Type",image.contentType);res.setHeader("Content-Length",image.bytes.byteLength);
      res.statusCode=200;res.end(image.bytes);return true;
    }
    const owner=(await options.authenticate(req)).accountId;
    await options.preflight();
    const result=item?await options.catalog.personal(owner,item[1]!):{items:[await options.catalog.platform(owner)]};
    res.setHeader("Cache-Control","private, no-store");res.setHeader("Content-Type","application/json; charset=utf-8");
    res.statusCode=200;res.end(JSON.stringify(result));return true;
  };
}
