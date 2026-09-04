import type { IncomingMessage, ServerResponse } from "node:http";

interface RouteContext {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly url: URL;
}

interface AccountMutation {
  readonly item: unknown;
  readonly replayed: boolean;
}

interface AccountRouteService<Principal> {
  getCenter(principal: Principal): Promise<unknown>;
  getPreferences(principal: Principal): Promise<unknown>;
  updateProfile(principal: Principal,body: Record<string,unknown>): Promise<AccountMutation>;
  updatePreferences(principal: Principal,body: Record<string,unknown>): Promise<AccountMutation>;
  requestExport(principal: Principal,body: Record<string,unknown>): Promise<unknown>;
  downloadExport(principal: Principal,exportId: string): Promise<unknown>;
  requestDeletion(principal: Principal,body: Record<string,unknown>): Promise<unknown>;
  cancelDeletion(principal: Principal,requestId: string,body: Record<string,unknown>): Promise<unknown>;
}

interface AccountRouteDependencies<Principal> {
  readonly service: AccountRouteService<Principal>;
  authenticate(request: IncomingMessage): Promise<Principal>;
  readJsonBody(request: IncomingMessage): Promise<unknown>;
  send(response: ServerResponse,status: number,payload: unknown): void;
}

function objectBody(value: unknown): Record<string,unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw Object.assign(new Error("请求内容格式无效"),{ statusCode:400,code:"ACCOUNT_INPUT_INVALID",expose:true });
  }
  return value as Record<string,unknown>;
}

function mutationKey(request: IncomingMessage, body: Record<string,unknown>): string {
  const headerValue = request.headers["idempotency-key"];
  const header = String(Array.isArray(headerValue) ? headerValue[0] ?? "" : headerValue ?? "").trim().toLowerCase();
  const bodyKey = String(body.idempotency_key ?? "").trim().toLowerCase();
  if (!header || header !== bodyKey) {
    throw Object.assign(new Error("请求头与请求体的账号幂等键不一致"),{ statusCode:400,code:"ACCOUNT_IDEMPOTENCY_KEY_MISMATCH",expose:true });
  }
  return bodyKey;
}

function sendMutation(response: ServerResponse, send: (response: ServerResponse,status: number,payload: unknown) => void, key: string, result: AccountMutation): void {
  response.setHeader("X-Idempotency-Key",key);
  response.setHeader("X-Idempotency-Replayed",result.replayed ? "true" : "false");
  send(response,200,result.item);
}

export function createAccountRoutes<Principal>(dependencies: AccountRouteDependencies<Principal>) {
  const { authenticate,readJsonBody,send,service } = dependencies;
  return async function accountRoutes({ req,res,url }: RouteContext): Promise<boolean> {
    if (url.pathname === "/api/account" && req.method === "GET") {
      send(res,200,await service.getCenter(await authenticate(req)));
      return true;
    }
    if (url.pathname === "/api/account/profile" && req.method === "PATCH") {
      const principal=await authenticate(req),body=objectBody(await readJsonBody(req)),key=mutationKey(req,body);
      sendMutation(res,send,key,await service.updateProfile(principal,body));
      return true;
    }
    if (url.pathname === "/api/account/preferences" && req.method === "GET") {
      send(res,200,await service.getPreferences(await authenticate(req)));
      return true;
    }
    if (url.pathname === "/api/account/preferences" && req.method === "PATCH") {
      const principal=await authenticate(req),body=objectBody(await readJsonBody(req)),key=mutationKey(req,body);
      sendMutation(res,send,key,await service.updatePreferences(principal,body));
      return true;
    }
    if (url.pathname === "/api/account/exports" && req.method === "POST") {
      send(res,202,await service.requestExport(await authenticate(req),objectBody(await readJsonBody(req))));
      return true;
    }
    const exportDownload = url.pathname.match(/^\/api\/account\/exports\/([^/]+)\/download$/u);
    if (exportDownload && req.method === "POST") {
      send(res,200,await service.downloadExport(await authenticate(req),decodeURIComponent(exportDownload[1] || "")));
      return true;
    }
    if (url.pathname === "/api/account/deletion" && req.method === "POST") {
      send(res,202,await service.requestDeletion(await authenticate(req),objectBody(await readJsonBody(req))));
      return true;
    }
    const deletion = url.pathname.match(/^\/api\/account\/deletion\/([^/]+)$/u);
    if (deletion && req.method === "DELETE") {
      send(res,200,await service.cancelDeletion(
        await authenticate(req),
        decodeURIComponent(deletion[1] || ""),
        objectBody(await readJsonBody(req)),
      ));
      return true;
    }
    return false;
  };
}
