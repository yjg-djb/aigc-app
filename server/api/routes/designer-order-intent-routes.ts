import { clearTimeout, setTimeout } from "node:timers";
import type { IncomingMessage,ServerResponse } from "node:http";
import { readJsonBody,send } from "../http.mjs";

const scheduleTimeout: (handler: () => void, timeoutMs: number) => NodeJS.Timeout = setTimeout;

const root="/api/ai/designer/order-intents";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const reject=(code:string,statusCode=400)=>Object.assign(Error("订单提交请求未完成"),{code,statusCode});
const httpErrors=new Set(["NOT_FOUND","METHOD","QUERY","DISABLED","CONTENT_TYPE","KEY","TOO_LARGE","JSON","COMMIT_BODY","INVALIDATE_BODY"].map(suffix=>`DESIGNER_ORDER_HTTP_${suffix}`));
const business=new Set([
  "AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE",
  "AI_DESIGNER_ORDER_DELIVERY_PREPARATION_UNAVAILABLE",
  "AI_DESIGNER_ORDER_INVALIDATION_SCHEMA_REQUIRED",
  "AI_DESIGNER_ORDER_INTENT_REVIEW_CHANGED",
  "AI_PRIVATE_RESULT_INPUT_INVALID","ADDRESS_INPUT_INVALID","AI_DESIGNER_ORDER_CONSUMER_REQUIRED","AI_DESIGNER_ORDER_OWNER_UNAVAILABLE",
  "AI_DESIGNER_ORDER_SUBMISSION_INPUT_INVALID","AI_DESIGNER_ORDER_IDEMPOTENCY_KEY_MISMATCH","AI_DESIGNER_ORDER_INTENT_KEY_CONFLICT",
  "AI_DESIGNER_ORDER_INTENT_ADDRESS_UNAVAILABLE","AI_DESIGNER_ORDER_INTENT_NOT_FOUND","AI_DESIGNER_ORDER_INTENT_CURSOR_INVALID",
  "AI_DESIGNER_ORDER_INTENT_EXPIRED","AI_DESIGNER_ORDER_IDEMPOTENCY_CONFLICT","AI_DESIGNER_ORDER_ADDRESS_UNAVAILABLE",
  "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE","AI_DESIGNER_PURCHASE_QUOTE_CHANGED","AI_DESIGNER_PURCHASE_VERSION_UNAVAILABLE",
  "AI_DESIGNER_PURCHASE_PRODUCT_UNAVAILABLE","AI_DESIGNER_PURCHASE_VARIANT_UNAVAILABLE","AI_DESIGNER_PURCHASE_CHECKOUT_DUPLICATE_LINE",
  "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE","AI_DESIGNER_PURCHASE_SOURCE_CONFLICT","AI_DESIGNER_MERCHANT_SOURCE_REQUIRED",
  "AI_DESIGNER_PURCHASE_VARIANT_REQUIRED","AI_DESIGNER_PURCHASE_QUANTITY_INVALID","AI_DESIGNER_PURCHASE_AMOUNT_INVALID",
  "AI_DESIGNER_PURCHASE_CURRENCY_UNSUPPORTED","AI_DESIGNER_PURCHASE_RULES_INVALID","AI_DESIGNER_PURCHASE_RULES_REQUIRED",
  "AI_DESIGNER_PURCHASE_CHECKOUT_INPUT_INVALID","AI_DESIGNER_PURCHASE_VERSION_CONFLICT","AI_DESIGNER_ORDER_STOCK_SHORTAGE",
]);
/** Unregistered candidate: does not modify /api/orders or enable production. */
export function createDesignerOrderIntentRoutes<Principal extends {readonly accountDomain?:"consumer"|"store"|"platform";readonly accountId:string}>(options:{
  authenticate(req:IncomingMessage):Promise<Principal>;
  readonly service?:{
    prepare(principal:Principal,body:unknown,key:unknown):Promise<unknown>;
    inspect(principal:Principal,key:unknown):Promise<unknown>;
    commit(principal:Principal,key:unknown,signal:AbortSignal,reviewVersion?:string):Promise<unknown>;
    invalidate?(principal:Principal,key:unknown,signal:AbortSignal):Promise<unknown>;
    review?(principal:Principal,key:unknown):Promise<unknown>;
    recent(principal:Principal,cursor?:unknown):Promise<unknown>;
  };
  readonly timeoutMs?:number;
}) {
  const timeout=options.timeoutMs??20000;
  if(!Number.isInteger(timeout)||timeout<25||timeout>30000)throw Error("INVALID_HTTP_TIMEOUT");
  return async({req,res,url}:{req:IncomingMessage;res:ServerResponse;url:URL}):Promise<boolean>=>{
    if(url.pathname!==root && !url.pathname.startsWith(`${root}/`))return false;
    res.setHeader("Cache-Control","no-store, private");res.setHeader("Pragma","no-cache");res.setHeader("X-Content-Type-Options","nosniff");
    const controller=new AbortController(),stop=()=>controller.abort();
    req.once("aborted",stop);res.once("close",stop);
    if(req.aborted||res.destroyed)stop();
    const timer=scheduleTimeout(()=>{
      stop();
      if(!res.destroyed&&!res.writableEnded)send(res,504,{code:"DESIGNER_ORDER_HTTP_TIMEOUT",message:"请求超时，订单结果尚未确认，请保留原提交编号查询。",retryable:false});
      if(!req.complete)req.destroy();
    },timeout);timer.unref();
    let authenticated=false;
    try{
      const principal=await options.authenticate(req);authenticated=true;controller.signal.throwIfAborted();
      if(principal.accountDomain!=="consumer")throw reject("AI_DESIGNER_ORDER_CONSUMER_REQUIRED",403);
      const parts=url.pathname===root?[]:url.pathname.slice(root.length+1).split("/");
      if(parts.length>2 || parts.length>0&&!uuid.test(parts[0]!) || parts.length===2&&!["commit","review","invalidate"].includes(parts[1]!))throw reject("DESIGNER_ORDER_HTTP_NOT_FOUND",404);
      const commit=parts[1]==="commit",invalidate=parts[1]==="invalidate",review=parts[1]==="review",list=parts.length===0&&req.method==="GET";
      if(commit||invalidate?req.method!=="POST":parts.length>=1?req.method!=="GET":req.method!=="GET"&&req.method!=="POST")throw reject("DESIGNER_ORDER_HTTP_METHOD",405);
      const query=[...url.searchParams.keys()];
      if(list?query.some(key=>key!=="beforeKey")||query.length>1:query.length>0)throw reject("DESIGNER_ORDER_HTTP_QUERY");
      if(!options.service)throw reject("DESIGNER_ORDER_HTTP_DISABLED",503);
      if(invalidate&&!options.service.invalidate)throw reject("DESIGNER_ORDER_HTTP_DISABLED",503);
      let result:unknown;
      if(req.method==="GET") {
        if(review&&!options.service.review)throw reject("DESIGNER_ORDER_HTTP_DISABLED",503);
        result=review?await options.service.review!(principal,parts[0]!):list?await options.service.recent(principal,url.searchParams.get("beforeKey")??undefined):{intent:await options.service.inspect(principal,parts[0]!)};
      }else{
        if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(req.headers["content-type"]??""))throw reject("DESIGNER_ORDER_HTTP_CONTENT_TYPE",415);
        const key=req.headers["idempotency-key"];
        const keyHeaders=req.rawHeaders.filter((_,i)=>i%2===0 && req.rawHeaders[i]!.toLowerCase()==="idempotency-key").length;
        if(typeof key!=="string"||!uuid.test(key)||keyHeaders!==1 || (commit||invalidate)&&key!==parts[0])throw reject("DESIGNER_ORDER_HTTP_KEY");
        if(Number(req.headers["content-length"])>65536)throw reject("DESIGNER_ORDER_HTTP_TOO_LARGE",413);
        let body:unknown;
        try{body=await readJsonBody(req,65536);}catch(error){
          if(error instanceof SyntaxError)throw reject("DESIGNER_ORDER_HTTP_JSON");
          if(error&&typeof error==="object"&&"statusCode" in error&&error.statusCode===413)throw reject("DESIGNER_ORDER_HTTP_TOO_LARGE",413);
          throw error;
        }
        controller.signal.throwIfAborted();
        let reviewVersion:string|undefined;
        if(commit){
          if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).some(field=>field!=="reviewVersion"))throw reject("DESIGNER_ORDER_HTTP_COMMIT_BODY");
          if("reviewVersion" in body){if(typeof body.reviewVersion!=="string"||!/^[a-f0-9]{64}$/u.test(body.reviewVersion))throw reject("DESIGNER_ORDER_HTTP_COMMIT_BODY");reviewVersion=body.reviewVersion;}
        }
        if(invalidate&&(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length>0))throw reject("DESIGNER_ORDER_HTTP_INVALIDATE_BODY");
        result={intent:invalidate?await options.service.invalidate!(principal,key,controller.signal):commit?await options.service.commit(principal,key,controller.signal,reviewVersion):await options.service.prepare(principal,body,key)};
      }
      controller.signal.throwIfAborted();send(res,200,result);
    }catch(error){
      if(!res.destroyed && !res.writableEnded){
        const e=error&&typeof error==="object"?error as {code?:unknown;statusCode?:unknown}:{};
        const own=typeof e.code==="string"&&httpErrors.has(e.code)&&typeof e.statusCode==="number"&&e.statusCode>=400&&e.statusCode<=599;
        const allowed=typeof e.code==="string"&&business.has(e.code)&&typeof e.statusCode==="number"&&e.statusCode>=400&&(e.statusCode<500||["AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE","AI_DESIGNER_ORDER_DELIVERY_PREPARATION_UNAVAILABLE","AI_DESIGNER_ORDER_INVALIDATION_SCHEMA_REQUIRED"].includes(e.code)&&e.statusCode===503);
        const auth=!authenticated&&(e.statusCode===401||e.statusCode===403);
        const status=auth?Number(e.statusCode):own||allowed?Number(e.statusCode):500;
        send(res,status,{code:auth?"DESIGNER_ORDER_AUTH_REQUIRED":own||allowed?e.code:"DESIGNER_ORDER_INTERNAL_ERROR",message:"请求未完成，请保留原提交编号查询结果。",retryable:false});
      }
    }finally{clearTimeout(timer);req.removeListener("aborted",stop);res.removeListener("close",stop);}
    return true;
  };
}
