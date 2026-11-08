import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, send } from "../http.mjs";
type Source = "work" | "favorite" | "cart";
type ImageResult = { bytes: Uint8Array; contentType: string; expiresAt: string };
const PERSON_PHOTO_MAX_BYTES = 7_000_000;
const tryOnError = (code = "AI_TRY_ON_INPUT_INVALID", statusCode = 400) => Object.assign(new Error("试穿素材需要刷新后重新选择"), { code, statusCode, expose: true });
const tryOnSource = (value: unknown): Source => { if (value !== "work" && value !== "favorite" && value !== "cart") throw tryOnError(); return value; };
const personPhotoId = (value: unknown): string => { if (typeof value !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(value)) throw tryOnError(); return value.toLowerCase(); };

export interface TryOnRouteServices {
  readonly sources: {
    list(user: string, source: Source, after?: string): Promise<unknown>;
    inspect(user: string, source: Source, id: string): Promise<Readonly<Record<"source" | "id" | "garmentKey" | "productId" | "variantId" | "title" | "slot" | "contentPath" | "unavailableReason", unknown>>>;
    // Structural: the route checks these fields and returns the service's context/display-product-profile.ts value as is.
    displayProfile?(user: string, source: Source, id: string): Promise<{ readonly source: Source; readonly id: string; readonly version: number }>;
  };
  readonly media: { readSource(user: string, source: Source, id: string, signal: AbortSignal): Promise<ImageResult> };
  readonly personal: {
    readGrant(token: string, signal: AbortSignal): Promise<ImageResult>;
    begin(user: string, body: unknown): Promise<unknown>;
    status(user: string, id: string): Promise<{ contentType: string }>;
    readAuthorized(user: string, id: string, signal: AbortSignal): Promise<ImageResult>;
    upload(user: string, id: string, bytes: Uint8Array, signal: AbortSignal): Promise<unknown>;
    complete(user: string, id: string, signal: AbortSignal): Promise<unknown>;
    revoke(user: string, id: string): Promise<unknown>;
  };
  readonly sourceGrants: { readGrant(token: string, signal: AbortSignal): Promise<ImageResult> };
}
async function readPhotoBytes(req: IncomingMessage, signal: AbortSignal) {
  signal.throwIfAborted();
  const chunks: Buffer[] = []; let length = 0;
  const declared = req.headers["content-length"];
  if (typeof declared !== "string" || !/^\d+$/u.test(declared) || Number(declared) < 16 || Number(declared) > PERSON_PHOTO_MAX_BYTES
    || req.headers["content-encoding"]) throw tryOnError("AI_PERSON_PHOTO_UPLOAD_SIZE_INVALID", 413);
  for await (const chunk of req) {
    signal.throwIfAborted();
    if (!(chunk instanceof Uint8Array)) throw tryOnError();
    length += chunk.byteLength;
    if (length > PERSON_PHOTO_MAX_BYTES || length > Number(declared) || chunks.length >= 4096) throw tryOnError("AI_PERSON_PHOTO_UPLOAD_SIZE_INVALID", 413);
    chunks.push(Buffer.from(chunk));
  }
  signal.throwIfAborted();
  if (length !== Number(declared)) throw tryOnError("AI_PERSON_PHOTO_UPLOAD_SIZE_INVALID", 400);
  return Buffer.concat(chunks, length);
}
export function createTryOnRoutes(options: {
  authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
  readonly service?: TryOnRouteServices;
}) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    const root = "/api/ai/try-on", path = url.pathname;
    if (!(path === root || path.startsWith(`${root}/`))) return false;
    if (!options.service) throw tryOnError("AI_TRY_ON_NOT_CONFIGURED", 503);
    const service = options.service, controller = new AbortController();
    const stop = () => {
      if (!res.writableEnded) {
        controller.abort();
        // A disconnected response must also release a stalled upload/body read.
        if (!req.complete && !req.destroyed) req.destroy();
      }
    };
    req.once("aborted", stop); res.once("close", stop);
    res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache"); res.setHeader("X-Content-Type-Options", "nosniff");
    const picture = (value: { bytes: Uint8Array; contentType: string; expiresAt: string }) => {
      controller.signal.throwIfAborted();
      if (!Number.isFinite(Date.parse(value.expiresAt)) || Date.parse(value.expiresAt) <= Date.now()) throw tryOnError("AI_TRY_ON_MEDIA_UNAVAILABLE", 404);
      res.setHeader("Content-Type", value.contentType); res.setHeader("Content-Length", String(value.bytes.byteLength));
      res.setHeader("X-AI-Result-Expires-At", value.expiresAt); res.statusCode = 200; res.end(value.bytes);
    };
    try {
      if (path === `${root}/person-media/content` && req.method === "GET") {
        if ([...url.searchParams.keys()].join(",") !== "access_token") throw tryOnError();
        picture(await service.personal.readGrant(url.searchParams.get("access_token")!, controller.signal)); return true;
      }
      if (path === `${root}/source-media/content` && req.method === "GET") {
        if ([...url.searchParams.keys()].join(",") !== "access_token") throw tryOnError();
        picture(await service.sourceGrants.readGrant(url.searchParams.get("access_token")!, controller.signal)); return true;
      }
      const { accountId } = await options.authenticate(req);
      controller.signal.throwIfAborted();
      const profile = /^\/api\/ai\/try-on\/display-profile\/(work|favorite|cart)\/([0-9a-f-]{36})$/u.exec(path);
      if (profile && req.method === "GET" && !url.search) {
        if (!service.sources.displayProfile) throw tryOnError("AI_DISPLAY_PROFILE_NOT_CONFIGURED", 503);
        const source = tryOnSource(profile[1]), id = personPhotoId(profile[2]);
        const value = await service.sources.displayProfile(accountId, source, id);
        controller.signal.throwIfAborted();
        if (value.source !== source || value.id !== id || value.version !== 1) throw tryOnError("AI_DISPLAY_PROFILE_MISMATCH", 502);
        send(res, 200, value); return true;
      }
      if (path === `${root}/sources` && req.method === "GET") {
        if (url.searchParams.getAll("source").length !== 1 || url.searchParams.getAll("after").length > 1
          || [...url.searchParams.keys()].some(key => key !== "source" && key !== "after")) throw tryOnError();
        send(res, 200, await service.sources.list(accountId, tryOnSource(url.searchParams.get("source")), url.searchParams.get("after") ?? undefined)); return true;
      }
      const source = /^\/api\/ai\/try-on\/sources\/(work|favorite|cart)\/([0-9a-f-]{36})\/content$/u.exec(path);
      if (source && req.method === "GET" && !url.search) {
        picture(await service.media.readSource(accountId, tryOnSource(source[1]), personPhotoId(source[2]), controller.signal)); return true;
      }
      const sourceItem = /^\/api\/ai\/try-on\/sources\/(work|favorite|cart)\/([0-9a-f-]{36})$/u.exec(path);
      if (sourceItem && req.method === "GET" && !url.search) {
        const value = await service.sources.inspect(accountId, tryOnSource(sourceItem[1]), personPhotoId(sourceItem[2]));
        controller.signal.throwIfAborted();
        send(res, 200, { source: value.source, id: value.id, garmentKey: value.garmentKey, productId: value.productId,
          variantId: value.variantId, title: value.title, slot: value.slot, contentPath: value.contentPath, unavailableReason: value.unavailableReason });
        return true;
      }
      if (path === `${root}/person-photos` && req.method === "POST" && !url.search) {
        const body = await readJsonBody(req, 4096); controller.signal.throwIfAborted();
        send(res, 200, await service.personal.begin(accountId, body)); return true;
      }
      const personal = /^\/api\/ai\/try-on\/person-photos\/([0-9a-f-]{36})(?:\/(upload|complete|revoke|content))?$/u.exec(path);
      if (!personal || url.search) return false;
      const id = personPhotoId(personal[1]);
      if (req.method === "GET" && !personal[2]) { send(res, 200, await service.personal.status(accountId, id)); return true; }
      if (req.method === "GET" && personal[2] === "content") { picture(await service.personal.readAuthorized(accountId, id, controller.signal)); return true; }
      if (req.method !== "POST") return false;
      if (personal[2] === "upload") {
        const status = await service.personal.status(accountId, id);
        if (req.headers["content-type"] !== status.contentType) throw tryOnError("AI_PERSON_PHOTO_CONTENT_INVALID", 422);
        send(res, 200, await service.personal.upload(accountId, id, await readPhotoBytes(req, controller.signal), controller.signal)); return true;
      }
      if (personal[2] === "complete" || personal[2] === "revoke") {
        const body = await readJsonBody(req, 1024);
        controller.signal.throwIfAborted();
        if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length) throw tryOnError();
        send(res, 200, personal[2] === "complete" ? await service.personal.complete(accountId, id, controller.signal) : await service.personal.revoke(accountId, id)); return true;
      }
      return false;
    } finally { req.removeListener("aborted", stop); res.removeListener("close", stop); }
  };
}
