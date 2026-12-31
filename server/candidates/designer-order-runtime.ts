import type { IncomingMessage } from "node:http";
import type { IdentityPrincipal } from "../context/account.ts";
import type { Database } from "../core/database.ts";
import type { PrivateResultReader } from "../context/ai-private-result.ts";
import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { loadDesignerOrderRuntimeConfiguration } from "./designer-order-configuration.ts";
import { readPostgresSchemaGate } from "../storage/postgres/runtime-schema-gate.ts";
import { designerOrderLedger, type DesignerOrderSchema } from "./designer-order-ledger.ts";
import { createDesignerOrderIntentsService } from "./designer-order-intents-service.ts";
import { createDesignerOrderIntentRoutes } from "../api/routes/designer-order-intent-routes.ts";
import { createDesignerMerchantDeliveryService } from "./designer-merchant-delivery-service.ts";
import type {MerchantDeliveryRecord} from "./designer-merchant-delivery-service.ts";
import { createDesignerMerchantDeliveryRoutes } from "../api/routes/designer-merchant-delivery-routes.ts";
import { createDesignerPurchaseService } from "./designer-purchase-service.ts";
import { createDesignerPurchaseRoutes } from "../api/routes/designer-purchase-routes.ts";
import type { DesignerDeliveryCopyStore } from "../context/designer-delivery-copy.ts";
import { createDesignerDeliveryJobsService } from "./designer-delivery-jobs-service.ts";

import { inspectDesignerPurchaseSchema } from "./designer-purchase-schema-check.ts";

const unavailable=()=>Object.assign(Error("设计订单运行条件未满足"),{code:"AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE",statusCode:503});
export interface DesignerOrderRuntimeResources {
  readonly database:Database;
  readonly reader:PrivateResultReader;
  readonly deliveryStorage?:DesignerDeliveryCopyStore;
  authenticate(req:IncomingMessage):Promise<IdentityPrincipal>;
  /** Deployment-owned, read-only OIDC/storage policy checks. Must honor signal.
   * Supplying a callback is not itself proof of production identity/ACL safety. */
  preflight(signal:AbortSignal):Promise<void>;
  /** Owns every resource this factory opened, including partial-open cleanup. */
  close():Promise<void>;
}
/** Disabled by default. No sockets, workers, migrations, env-file loading or registration. */
export async function createDesignerOrderRuntimeCandidate(options:{
  readonly environment:Readonly<Record<string,string|undefined>>;
  openResources(configuration:Readonly<{schema:DesignerOrderSchema;storageIdentity:string}>):Promise<DesignerOrderRuntimeResources>;
}) {
  const configuration=loadDesignerOrderRuntimeConfiguration(options.environment);
  if(!configuration)return null;
  const {storageIdentity,schema}=configuration;
  const migrations=designerOrderLedger(schema);
  let resources:DesignerOrderRuntimeResources;
  try{resources=await options.openResources(configuration);}catch{throw unavailable();}
  // Pin the handles once: admission and business operations must use the same
  // objects even if the factory owner later replaces its resource properties.
  const {database,reader,deliveryStorage}=resources;
  const termination=new AbortController(),active=new Set<Promise<unknown>>();
  let closing=false,closePromise:Promise<void>|undefined;
  const close=()=>{
    if(!closePromise){closing=true;termination.abort();closePromise=(async()=>{await Promise.allSettled([...active]);await resources.close();})();}
    return closePromise;
  };
  async function track<T>(work:()=>Promise<T>) {
    const pending=Promise.resolve().then(work);active.add(pending);
    try{return await pending;}finally{active.delete(pending);}
  }
  async function gate(signal?:AbortSignal) {
    try{
      if(closing)throw unavailable();
      const combined=AbortSignal.any([termination.signal,AbortSignal.timeout(10000),...(signal?[signal]:[])]);
      combined.throwIfAborted();
      assertPrivateStorageIdentity(storageIdentity,reader.storageIdentity);
      if(deliveryStorage)assertPrivateStorageIdentity(storageIdentity,deliveryStorage.storageIdentity);
      if(!(await readPostgresSchemaGate(database,migrations,schema)).compatible)throw unavailable();
      combined.throwIfAborted();await resources.preflight(combined);combined.throwIfAborted();
      // Recheck mutable adapter identity after preflight. Schema reads are exact
      // admission observations, not a lock held across all subsequent operations.
      assertPrivateStorageIdentity(storageIdentity,reader.storageIdentity);
      if(deliveryStorage)assertPrivateStorageIdentity(storageIdentity,deliveryStorage.storageIdentity);
    }catch{throw unavailable();}
  }
  try{
    if(typeof resources.authenticate!=="function"||typeof resources.preflight!=="function"||typeof reader.read!=="function")throw unavailable();
    if(deliveryStorage&&(typeof deliveryStorage.read!=="function"||typeof deliveryStorage.writeDesignerDeliveryCopy!=="function"))throw unavailable();
    await gate();
  }catch{try{await close();}catch{throw unavailable();}throw unavailable();}
  const deliveryJobs=deliveryStorage?createDesignerDeliveryJobsService(database,deliveryStorage):null;
  const service=createDesignerOrderIntentsService(database,reader,deliveryJobs?{stageDelivery:async(user,version,signal)=>{
    await gate(signal);
    try{return await deliveryJobs.stage(user,version,signal);}catch{
      throw Object.assign(Error("订单设计准备未完成，请使用原提交编号查询或重试。"),{code:"AI_DESIGNER_ORDER_DELIVERY_PREPARATION_UNAVAILABLE",statusCode:503});
    }
  }}:{});
  const route=createDesignerOrderIntentRoutes({
    authenticate:async req=>{if(closing)throw unavailable();return resources.authenticate(req);},
    service:{
      prepare:async(...args)=>{await gate();return service.prepare(...args);},
      inspect:async(...args)=>{await gate();return service.inspect(...args);},
      review:async(...args)=>{await gate();return service.review(...args);},
      recent:async(...args)=>{await gate();return service.recent(...args);},
      commit:async(principal,key,signal,reviewVersion)=>{const combined=AbortSignal.any([signal,termination.signal]);await gate(combined);return service.commit(principal,key,combined,reviewVersion);},
      invalidate:async(principal,key,signal)=>{const combined=AbortSignal.any([signal,termination.signal]);await gate(combined);return service.invalidate(principal,key,combined);},
    },
  });
  const purchase=createDesignerPurchaseService(database);
  const purchaseRoute=createDesignerPurchaseRoutes({authenticate:req=>resources.authenticate(req),service:{
    product:async(principal,body,signal)=>{const combined=AbortSignal.any([signal,termination.signal]);await gate(combined);return purchase.product(principal,body,combined);},
    cart:async(principal,body,signal)=>{const combined=AbortSignal.any([signal,termination.signal]);await gate(combined);return purchase.cart(principal,body,combined);},
    context:async(principal,body,signal)=>{const combined=AbortSignal.any([signal,termination.signal]);await gate(combined);return purchase.context(principal,body,combined);},
    summary:async(principal,body,signal)=>{const combined=AbortSignal.any([signal,termination.signal]);await gate(combined);return purchase.summary(principal,body,combined);},
    quote:async(principal,body,signal)=>{const combined=AbortSignal.any([signal,termination.signal]);await gate(combined);return purchase.quote(principal,body,combined);},
  }});
  return Object.freeze({
    createMerchantDeliveryRoute(authenticate:(req:IncomingMessage)=>Promise<IdentityPrincipal>,
      lookup?:(req:IncomingMessage,actor:string,itemId:string)=>Promise<MerchantDeliveryRecord>,
      platformLookup?:(req:IncomingMessage,actor:string,itemId:string)=>Promise<MerchantDeliveryRecord>) {
      const delivery=createDesignerMerchantDeliveryService(database,reader);
      const merchantRoute=createDesignerMerchantDeliveryRoutes({authenticate,readAdmin:async(principal,itemId,signal,req)=>{
        const combined=AbortSignal.any([signal,termination.signal]);await gate(combined);
        return delivery.readPlatform(principal,itemId,combined,platformLookup?(actor,id)=>platformLookup(req,actor.accountId,id):undefined);
      },read:async(principal,itemId,signal,req)=>{
        const combined=AbortSignal.any([signal,termination.signal]);await gate(combined);
        return delivery.read(principal,itemId,combined,lookup?(actor,id)=>lookup(req,actor.accountId,id):undefined);
      }});
      return (context:Parameters<typeof merchantRoute>[0])=>track(()=>merchantRoute(context));
    },
    routes:Object.freeze([(context:Parameters<typeof route>[0])=>track(()=>route(context)),(context:Parameters<typeof purchaseRoute>[0])=>track(()=>purchaseRoute(context))]),
    readiness:()=>track(async()=>{try{await gate();return {ready:true as const,status:"admission_checks_passed" as const,privateObjectRead:"not_probed" as const};}catch{return {ready:false as const,status:closing?"closed" as const:"unavailable" as const,privateObjectRead:"not_probed" as const};}}),
    // Explicit diagnostics only. Startup/readiness keep their existing admission
    // contract; the probe owns no routes, business calls or schema installation.
    inspectPurchaseSchema:(signal?:AbortSignal)=>track(()=>inspectDesignerPurchaseSchema(database,
      AbortSignal.any([termination.signal,AbortSignal.timeout(30000),...(signal?[signal]:[])]),schema)),
    close,
  });
}
