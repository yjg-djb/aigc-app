import type { IncomingMessage, ServerResponse } from "node:http";
import type { IdentityPrincipal } from "../../context/account.ts";
import type { OrderReviewMutationResult, OrderReviewsPage } from "../../context/order-reviews.ts";

interface Service {
  listReviews(
    principal: IdentityPrincipal,
    query: { readonly tab?: unknown; readonly orderId?: unknown; readonly cursor?: unknown; readonly limit?: unknown },
  ): Promise<OrderReviewsPage>;
  createReview(
    principal: IdentityPrincipal,
    orderId: string,
    body: unknown,
    headerKey: unknown,
  ): Promise<OrderReviewMutationResult>;
}

interface Context {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly url: URL;
}

interface Dependencies {
  readonly service: Service;
  authenticate(req: IncomingMessage): Promise<IdentityPrincipal>;
  readJsonBody(req: IncomingMessage): Promise<unknown>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}

export function createOrderReviewsRoutes({ service, authenticate, readJsonBody, send }: Dependencies) {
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
    return false;
  };
}
