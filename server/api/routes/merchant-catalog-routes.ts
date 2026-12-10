import type { IncomingMessage,ServerResponse } from "node:http";

interface RouteContext { readonly req: IncomingMessage;readonly res: ServerResponse;readonly url: URL }
interface StoreGovernanceMutation { readonly item: unknown;readonly key: string;readonly replayed: boolean }
interface MerchantCatalogRouteService<Principal> {
  getStoreApplication(principal: Principal): Promise<unknown>;
  submitStoreApplication(principal: Principal,body: unknown): Promise<unknown>;
  listActiveStoreOptions?(principal: Principal): Promise<{ items: readonly { id: string; name: string }[] }>;
  listStoreApplications(principal: Principal,query: { status:string|null;qualification:string|null;cursor:string|null;limit:string|null }): Promise<unknown>;
  getStoreApplicationDetail(principal: Principal,storeId: string): Promise<unknown>;
  getStoreApplicationHistory(principal: Principal,storeId: string,query:{cursor:string|null;limit:string|null}): Promise<unknown>;
  updateStoreQualification(principal: Principal,storeId: string,body: unknown,key: unknown): Promise<StoreGovernanceMutation>;
  transitionStore(principal: Principal,storeId: string,body: unknown,key: unknown): Promise<StoreGovernanceMutation>;
  getMerchantStore(principal: Principal): Promise<unknown>;
  updateMerchantStore(principal: Principal,body: unknown): Promise<unknown>;
  getManufacturingProfile(principal: Principal): Promise<unknown>;
  saveManufacturingProfile(principal: Principal,body: unknown): Promise<unknown>;
  getProductTemplate(principal: Principal,productId: string): Promise<unknown>;
  saveProductTemplate(principal: Principal,productId: string,body: unknown): Promise<unknown>;
  listCatalogTasks(principal: Principal,cursor:string|null,limit: string|null): Promise<unknown>;
  listCatalogTaskItems(principal:Principal,taskId:string,cursor:string|null,limit:string|null):Promise<unknown>;
  preflightCatalogTask(principal: Principal,body: unknown,key:unknown): Promise<unknown>;
  executeCatalogTask(principal: Principal,body: unknown,key:unknown): Promise<StoreGovernanceMutation>;
  rollbackCatalogTask(principal: Principal,taskId: string,body:unknown,key:unknown): Promise<StoreGovernanceMutation>;
  preflightProductImport(principal: Principal,body: unknown,key:unknown): Promise<unknown>;
  executeProductImport(principal: Principal,body: unknown,key:unknown): Promise<StoreGovernanceMutation>;
}
interface Dependencies<Principal> {
  readonly service: MerchantCatalogRouteService<Principal>;
  authenticate(request: IncomingMessage): Promise<Principal>;
  readJsonBody(request: IncomingMessage): Promise<unknown>;
  send(response: ServerResponse,status: number,payload: unknown): void;
}

function routeId(pathname: string,pattern: RegExp): string | null {
  const match=pathname.match(pattern);return match?.[1] ? decodeURIComponent(match[1]) : null;
}
function requireViewedRevision(body: unknown): void {
  if (!body || typeof body!=="object" || !("expected_revision" in body) || typeof body.expected_revision!=="string" || !/^[a-f0-9]{64}$/u.test(body.expected_revision)) throw Object.assign(new Error("请重新打开店铺详情后再操作。"),{statusCode:400,code:"STORE_GOVERNANCE_REVISION_REQUIRED"});
}

function sendGovernance(response: ServerResponse,send: Dependencies<unknown>["send"],result: StoreGovernanceMutation,status=200): void {
  response.setHeader("X-Idempotency-Key",result.key);
  response.setHeader("X-Idempotency-Replayed",result.replayed ? "true" : "false");
  send(response,status,result.item);
}

export function createMerchantCatalogRoutes<Principal>({ service,authenticate,readJsonBody,send }: Dependencies<Principal>) {
  return async function merchantCatalogRoutes({ req,res,url }: RouteContext): Promise<boolean> {
    if (url.pathname==="/api/store-application" && req.method==="GET") { send(res,200,await service.getStoreApplication(await authenticate(req)));return true; }
    if (url.pathname==="/api/store-application" && req.method==="POST") { send(res,201,await service.submitStoreApplication(await authenticate(req),await readJsonBody(req)));return true; }
    if (url.pathname==="/api/admin/store-options" && req.method==="GET") {
      if (typeof service.listActiveStoreOptions==="function") {
        send(res,200,await service.listActiveStoreOptions(await authenticate(req)));
      } else {
        const page=await service.listStoreApplications(await authenticate(req),{ status:"active",limit:"50",qualification:null,cursor:null }) as { items?: { id: string; name: string }[] };
        send(res,200,{ items:(page.items ?? []).map(item=>({ id:item.id,name:item.name })) });
      }
      return true;
    }
    if (url.pathname==="/api/admin/store-applications" && req.method==="GET") {
      send(res,200,await service.listStoreApplications(await authenticate(req),{ status:url.searchParams.get("status"),qualification:url.searchParams.get("qualification"),cursor:url.searchParams.get("cursor"),limit:url.searchParams.get("limit") }));return true;
    }
    const historyId=routeId(url.pathname,/^\/api\/admin\/store-applications\/([^/]+)\/history$/u);
    if (historyId && req.method==="GET") { send(res,200,await service.getStoreApplicationHistory(await authenticate(req),historyId,{cursor:url.searchParams.get("cursor"),limit:url.searchParams.get("limit")}));return true; }
    const qualificationId=routeId(url.pathname,/^\/api\/admin\/store-applications\/([^/]+)\/qualification$/u);
    if (qualificationId && req.method==="PATCH") { const principal=await authenticate(req),body=await readJsonBody(req);requireViewedRevision(body);const result=await service.updateStoreQualification(principal,qualificationId,body,req.headers["idempotency-key"]);sendGovernance(res,send,result);return true; }
    const applicationId=routeId(url.pathname,/^\/api\/admin\/store-applications\/([^/]+)$/u);
    if (applicationId && req.method==="GET") { send(res,200,await service.getStoreApplicationDetail(await authenticate(req),applicationId));return true; }
    if (applicationId && req.method==="PATCH") {
      const principal=await authenticate(req),body=await readJsonBody(req);
      // HTTP callers must supply the snapshot they actually viewed. Never fetch it on their behalf.
      requireViewedRevision(body);
      const result=await service.transitionStore(principal,applicationId,body,req.headers["idempotency-key"]);sendGovernance(res,send,result);return true;
    }
    if (url.pathname==="/api/merchant/store" && req.method==="GET") { send(res,200,await service.getMerchantStore(await authenticate(req)));return true; }
    if (url.pathname==="/api/merchant/store" && req.method==="PATCH") { send(res,200,await service.updateMerchantStore(await authenticate(req),await readJsonBody(req)));return true; }
    if (url.pathname==="/api/merchant/manufacturing-profile" && req.method==="GET") { send(res,200,await service.getManufacturingProfile(await authenticate(req)));return true; }
    if (url.pathname==="/api/merchant/manufacturing-profile" && req.method==="PUT") { send(res,200,await service.saveManufacturingProfile(await authenticate(req),await readJsonBody(req)));return true; }
    const templateId=routeId(url.pathname,/^\/api\/merchant\/products\/([^/]+)\/template$/u);
    if (templateId && req.method==="GET") { send(res,200,await service.getProductTemplate(await authenticate(req),templateId));return true; }
    if (templateId && req.method==="PUT") { send(res,200,await service.saveProductTemplate(await authenticate(req),templateId,await readJsonBody(req)));return true; }
    if (url.pathname==="/api/merchant/catalog-tasks" && req.method==="GET") { send(res,200,await service.listCatalogTasks(await authenticate(req),url.searchParams.get("cursor"),url.searchParams.get("limit")));return true; }
    if (url.pathname==="/api/merchant/catalog-tasks/preflight" && req.method==="POST") { send(res,200,await service.preflightCatalogTask(await authenticate(req),await readJsonBody(req),req.headers["idempotency-key"]));return true; }
    if (url.pathname==="/api/merchant/catalog-tasks" && req.method==="POST") { sendGovernance(res,send as never,await service.executeCatalogTask(await authenticate(req),await readJsonBody(req),req.headers["idempotency-key"]),202);return true; }
    const taskItemsId=routeId(url.pathname,/^\/api\/merchant\/catalog-tasks\/([^/]+)\/items$/u);
    if(taskItemsId&&req.method==="GET"){send(res,200,await service.listCatalogTaskItems(await authenticate(req),taskItemsId,url.searchParams.get("cursor"),url.searchParams.get("limit")));return true;}
    const rollbackId=routeId(url.pathname,/^\/api\/merchant\/catalog-tasks\/([^/]+)\/rollback$/u);
    if (rollbackId && req.method==="POST") { sendGovernance(res,send as never,await service.rollbackCatalogTask(await authenticate(req),rollbackId,await readJsonBody(req),req.headers["idempotency-key"]));return true; }
    if (url.pathname==="/api/products/import/preflight" && req.method==="POST") { send(res,200,await service.preflightProductImport(await authenticate(req),await readJsonBody(req),req.headers["idempotency-key"]));return true; }
    if (url.pathname==="/api/products/import" && req.method==="POST") { sendGovernance(res,send as never,await service.executeProductImport(await authenticate(req),await readJsonBody(req),req.headers["idempotency-key"]),202);return true; }
    return false;
  };
}
