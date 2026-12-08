import type {IncomingMessage,ServerResponse} from "node:http";
import type {RateLimitIdentity} from "./request-security.ts";
import type {IdentityPrincipal} from "../context/account.ts";
import {managementRequestDomain} from "../engines/management-identity.ts";
import {managementBookProxy} from "../candidates/management-book-proxy.ts";
import {managementBookScope} from "../candidates/management-book-reader.ts";
import {alipayPublicRoute,genericRefundPath,genericRefundReadPath} from "../candidates/alipay-accounting-channel.ts";
import {createRequestIdentityResolver} from "./request-identity.ts";
import {managementAfterSaleAction,isAfterSaleReview} from "../candidates/management-after-sale-actions.ts";
import {readAfterSaleActionBody} from "./routes/after-sales-routes.ts";
import {readJsonBody} from "./http.mjs";

type Route = (context:{req:IncomingMessage;res:ServerResponse;url:URL})=>Promise<boolean>;
type Dispatch = (request:IncomingMessage,response:ServerResponse)=>Promise<void>;
type RateIdentity = (request:IncomingMessage)=>Promise<RateLimitIdentity|null>;

export function createIsolatedServiceIngress(options:{
  environment: NodeJS.ProcessEnv;
  payment?: {dispatch:Route;dispatchAfterSaleAction?:Route} | null;
  ordinaryRateIdentity: RateIdentity;
  verifyToken(request:IncomingMessage,domain:"store"|"platform"|null): Promise<IdentityPrincipal>;
}) {
  const books=managementBookProxy(options.environment);
  const bookEnabled=Boolean(options.environment.MANAGEMENT_READ_SOCKET)||options.environment.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1";
  function destination(method:string|undefined,path:string):Route|null {
    if(bookEnabled && managementBookScope(method??"",path))return books;
    if(options.payment && (method==="GET" || method==="POST") && alipayPublicRoute(path))return options.payment.dispatch;
    return null;
  }
  function sharedAfterSale(method:string|undefined,path:string):Route|null {
    const shared = (method==="POST" && genericRefundPath.test(path)) || (method==="GET" && genericRefundReadPath.test(path));
    return shared ? options.payment?.dispatchAfterSaleAction??null : null;
  }
  const endpointIdentity=createRequestIdentityResolver(req=>options.verifyToken(req,managementRequestDomain(req.url,req.headers["x-ido-identity-scope"],req.method)));
  return {
    async resolveRateLimitIdentity(req:IncomingMessage){
      const path=new URL(req.url??"/","http://localhost").pathname;
      if(!destination(req.method,path) && !sharedAfterSale(req.method,path))return options.ordinaryRateIdentity(req);
      // Account limits use the signed principal. The isolated service independently enforces current registration and role.
      return endpointIdentity.resolveRateLimitIdentity(req);
    },
    before(ordinary:Dispatch):Dispatch{
      return async(req,res)=>{
        const url=new URL(req.url??"/","http://localhost");
        let route=destination(req.method,url.pathname);
        const review=bookEnabled && managementAfterSaleAction(req.method??"",url.pathname);
        if(review){
          await endpointIdentity.authenticate(req);
          const context={req,res,url};
          if(req.method==="POST"){
            const body=await readAfterSaleActionBody(req,request=>readJsonBody(request,65536));
            if(isAfterSaleReview(review.role,body)){
              if(!await books(context,Buffer.from(JSON.stringify(body))))await ordinary(req,res);
              return;
            }
            route=null; // Money commands retain their dedicated accounting handler.
          }else if(review.role==="platform" && options.payment?.dispatchAfterSaleAction){
            if(await options.payment.dispatchAfterSaleAction(context))return;
          }
        }
        if(!route){
          const shared=sharedAfterSale(req.method,url.pathname);
          if(shared){
            await endpointIdentity.authenticate(req);
            if(await shared({req,res,url}))return;
          }
          await ordinary(req,res);return;
        }
        if(!await route({req,res,url})){
          if(review && req.method==="GET"){await ordinary(req,res);return;}
          throw Object.assign(Error("专用服务未受理请求"),{statusCode:503,code:"ISOLATED_SERVICE_UNAVAILABLE",expose:true});
        }
      };
    }
  };
}

