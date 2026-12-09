import type { IncomingMessage, ServerResponse } from "node:http";

interface Service<Principal = unknown> {
  listReviews(
    principal: Principal,
    query: { readonly tab?: unknown; readonly orderId?: unknown; readonly cursor?: unknown; readonly limit?: unknown },
  ): Promise<unknown>;
  createReview(
    principal: Principal,
    orderId: string,
    body: unknown,
    headerKey: unknown,
  ): Promise<{ readonly status: number; readonly item: unknown; readonly replayed: boolean }>;
  listModerationQueue?(
    principal: Principal,
    query: { readonly status?: unknown; readonly cursor?: unknown; readonly limit?: unknown },
  ): Promise<unknown>;
  moderateReview?(
    principal: Principal,
    reviewId: string,
    body: unknown,
    headerKey: unknown,
  ): Promise<{ readonly status: number; readonly item: unknown; readonly replayed: boolean }>;
  listMerchantReviews?(
    principal: Principal,
    query: { readonly filter?: unknown; readonly limit?: unknown },
  ): Promise<unknown>;
  replyMerchantReview?(
    principal: Principal,
    reviewId: string,
    body: unknown,
    headerKey: unknown,
  ): Promise<{ readonly item: unknown; readonly replayed: boolean }>;
}

interface Context {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly url: URL;
}

interface Dependencies<Principal = unknown> {
  readonly service: Service<Principal>;
  authenticate(req: IncomingMessage): Promise<Principal>;
  readJsonBody(req: IncomingMessage): Promise<unknown>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}

export function createOrderReviewsRoutes<Principal = unknown>({ service, authenticate, readJsonBody, send }: Dependencies<Principal>) {
  return async ({ req, res, url }: Context): Promise<boolean> => {
    if (url.pathname === "/api/orders/reviews" && req.method === "GET") {
      const principal = await authenticate(req);
      send(res, 200, await service.listReviews(principal, {
        tab: url.searchParams.get("tab"),
        orderId: url.searchParams.get("orderId"),
        cursor: url.searchParams.get("cursor"),
        limit: url.searchParams.get("limit"),
      }));
      return true;
    }
    const createMatch = url.pathname.match(/^\/api\/orders\/([^/]+)\/reviews$/u);
    if (createMatch && req.method === "POST") {
      const principal = await authenticate(req);
      const key = req.headers["idempotency-key"];
      const result = await service.createReview(
        principal,
        decodeURIComponent(createMatch[1] || ""),
        await readJsonBody(req),
        key,
      );
      res.setHeader("X-Idempotency-Key", String(Array.isArray(key) ? key[0] : key ?? "").trim());
      res.setHeader("X-Idempotency-Replayed", result.replayed ? "true" : "false");
      send(res, result.status, result.item);
      return true;
    }
    if (url.pathname === "/api/admin/order-reviews" && req.method === "GET" && service.listModerationQueue) {
      const principal = await authenticate(req);
      send(res, 200, await service.listModerationQueue(principal, {
        status: url.searchParams.get("status"),
        cursor: url.searchParams.get("cursor"),
        limit: url.searchParams.get("limit"),
      }));
      return true;
    }
    const moderateMatch = url.pathname.match(/^\/api\/admin\/order-reviews\/([^/]+)$/u);
    if (moderateMatch && req.method === "PATCH" && service.moderateReview) {
      const principal = await authenticate(req);
      const key = req.headers["idempotency-key"];
      const result = await service.moderateReview(
        principal,
        decodeURIComponent(moderateMatch[1] || ""),
        await readJsonBody(req),
        key,
      );
      res.setHeader("X-Idempotency-Key", String(Array.isArray(key) ? key[0] : key ?? "").trim());
      res.setHeader("X-Idempotency-Replayed", result.replayed ? "true" : "false");
      send(res, result.status, result.item);
      return true;
    }
    if (url.pathname === "/api/merchant/reviews" && req.method === "GET" && service.listMerchantReviews) {
      const principal = await authenticate(req);
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.listMerchantReviews(principal, {
        filter: url.searchParams.get("filter"),
        limit: url.searchParams.get("limit"),
      }));
      return true;
    }
    const merchantReplyMatch = url.pathname.match(/^\/api\/merchant\/reviews\/([^/]+)\/reply$/u);
    if (merchantReplyMatch && req.method === "POST" && service.replyMerchantReview) {
      const principal = await authenticate(req);
      const key = req.headers["idempotency-key"];
      const result = await service.replyMerchantReview(
        principal,
        decodeURIComponent(merchantReplyMatch[1] || ""),
        await readJsonBody(req),
        key,
      );
      res.setHeader("X-Idempotency-Replayed", result.replayed ? "true" : "false");
      send(res, 200, result.item);
      return true;
    }
    return false;
  };
}
