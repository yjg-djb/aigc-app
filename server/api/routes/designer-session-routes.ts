import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, send } from "../http.mjs";
import { isAnonymousDesignerTemplateRead } from "../agent-app-routing.ts";
const designerError = (code: string, statusCode: number) => Object.assign(new Error("设计请求暂不可用"), { code: `AI_DESIGNER_${code}`, statusCode, expose: true });

export function createDesignerSessionRoutes(options:{
  authenticate(req:IncomingMessage):Promise<{readonly accountId:string}>;
  readonly service?: {
    drafts?(user:string,after:unknown):Promise<unknown>;
    credits?(user:string):Promise<unknown>;
    templates?(user:string|null,parameters:URLSearchParams):Promise<unknown>;
    readDraft?(user:string,id:string):Promise<unknown>;
    saveDraft?(user:string,id:string,body:unknown):Promise<unknown>;
    create(user: string, body: unknown): Promise<unknown>;
    latest(user: string, templateId: unknown): Promise<unknown>;
    get(user: string, id: string): Promise<unknown>;
    turn(user: string, id: string, body: unknown): Promise<unknown>;
    generate(user: string, id: string, body: unknown): Promise<unknown>;
  };
}) {
  return async ({req,res,url}:{req:IncomingMessage;res:ServerResponse;url:URL})=>{
    const root="/api/ai/designer/sessions",path=url.pathname;
    if(!path.startsWith(root))return false;
    const workspace=path.match(/^\/api\/ai\/designer\/sessions\/(drafts|credits|templates|[0-9a-f-]{36}\/draft)$/u);
    if(workspace&&(req.method==="GET"||req.method==="POST"&&workspace[1]!.endsWith("/draft"))) {
      res.setHeader("Cache-Control","no-store, private");res.setHeader("Pragma","no-cache");res.setHeader("X-Content-Type-Options","nosniff");
      const kind=workspace[1]!,service=options.service;
      const publicTemplates=isAnonymousDesignerTemplateRead(req);
      const accountId=publicTemplates?null:(await options.authenticate(req)).accountId;
      if(!service)throw designerError("NOT_CONFIGURED",503);
      if(kind!=="templates"&&(kind==="drafts"?[...url.searchParams.keys()].some(key=>key!=="after")||url.searchParams.getAll("after").length>1:!!url.search))throw designerError("INPUT_INVALID",400);
      let result;
      if(kind==="drafts"&&service.drafts)result=await service.drafts(accountId!,url.searchParams.get("after"));
      else if(kind==="credits"&&service.credits)result=await service.credits(accountId!);
      else if(kind==="templates"&&service.templates)result=await service.templates(accountId,url.searchParams);
      else if(kind.endsWith("/draft")&&req.method==="GET"&&service.readDraft)result=await service.readDraft(accountId!,kind.split("/")[0]!);
      else if(kind.endsWith("/draft")&&req.method==="POST"&&service.saveDraft)result=await service.saveDraft(accountId!,kind.split("/")[0]!,await readJsonBody(req,16384));
      else throw designerError("NOT_CONFIGURED",503);
      send(res,200,result);return true;
    }
    const match=/^\/api\/ai\/designer\/sessions\/([0-9a-f-]{36})(?:\/(turns|generate))?$/u.exec(path);
    const latest=path===`${root}/latest`;
    if(!(req.method==="GET"&&(latest||match&&!match[2]) || req.method==="POST"&&(path===root||match?.[2])))return false;
    res.setHeader("Cache-Control","no-store, private");res.setHeader("Pragma","no-cache");res.setHeader("X-Content-Type-Options","nosniff");
    const {accountId}=await options.authenticate(req);
    if(!options.service)throw designerError("NOT_CONFIGURED",503);
    if(latest ? [...url.searchParams.keys()].join(",")!=="templateId" : !!url.search)throw designerError("INPUT_INVALID",400);
    if(req.method==="GET")send(res,200,latest?await options.service.latest(accountId,url.searchParams.get("templateId")):await options.service.get(accountId,match![1]!));
    else{
      const body=await readJsonBody(req,65536);
      if(path===root)send(res,201,await options.service.create(accountId,body));
      else if(match![2]==="turns")send(res,202,await options.service.turn(accountId,match![1]!,body));
      else send(res,202,await options.service.generate(accountId,match![1]!,body));
    }
    return true;
  };
}
