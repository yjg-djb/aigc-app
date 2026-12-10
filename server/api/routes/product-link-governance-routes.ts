import type { IncomingMessage, ServerResponse } from "node:http";

interface Principal {
  readonly accountId: string;
  readonly subject: string;
  readonly issuer: string;
  readonly email: string | null;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly role: "consumer" | "merchant" | "admin";
  readonly accountDomain?: "consumer" | "store" | "platform";
  readonly assuranceLevel: "aal1" | "aal2" | null;
  readonly authenticationMethods: readonly { readonly method: string; readonly timestamp: number }[];
}

interface ProductLinkRouteService {
  checkConsumerLinkability(principal: Principal, productIdsRaw: unknown): Promise<unknown>;
  listConsumerLinkRequests(principal: Principal): Promise<unknown>;
  createConsumerLinkRequest(principal: Principal, bodyRaw: unknown): Promise<unknown>;
  getStoreLinkSettings(principal: Principal): Promise<unknown>;
  setStoreLinkPolicy(principal: Principal, bodyRaw: unknown): Promise<unknown>;
  setStoreProductLinkOverride(principal: Principal, productIdRaw: string, bodyRaw: unknown): Promise<unknown>;
  listStoreLinkAuthorizations(
    principal: Principal,
    statusRaw: string | null,
    options?: { readonly q?: string | null; readonly limit?: string | null; readonly cursor?: string | null },
  ): Promise<unknown>;
  reviewStoreLinkAuthorization(
    principal: Principal,
    authIdRaw: string,
    bodyRaw: unknown,
    headerKey: unknown,
  ): Promise<{ readonly item: unknown; readonly replayed: boolean }>;
  listStoreLinkedCreations(
    principal: Principal,
    limitRaw: string | null,
    options?: { readonly q?: string | null; readonly cursor?: string | null },
  ): Promise<unknown>;
  unlinkStoreCreationProducts(
    principal: Principal,
    creationIdRaw: string,
    bodyRaw: unknown,
    headerKey: unknown,
  ): Promise<{ readonly creation_id: string; readonly removed_product_ids: readonly string[]; readonly replayed: boolean }>;
}

interface Context {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly url: URL;
}

interface Dependencies {
  readonly service: ProductLinkRouteService;
  authenticate(req: IncomingMessage): Promise<Principal>;
  readJsonBody(req: IncomingMessage, maxBytes?: number): Promise<unknown>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}

export function createProductLinkGovernanceRoutes({ service, authenticate, readJsonBody, send }: Dependencies) {
  return async ({ req, res, url }: Context): Promise<boolean> => {
    const path = url.pathname;
    const method = req.method ?? "";

    // Consumer product linking eligibility & creator request routes
    if (path === "/api/account/product-links/eligibility") {
      if (method === "GET") {
        const principal = await authenticate(req);
        res.setHeader("Cache-Control", "no-store");
        send(res, 200, await service.checkConsumerLinkability(principal, url.searchParams.get("product_ids") ?? ""));
        return true;
      }
      if (method === "POST") {
        const principal = await authenticate(req);
        const body = (await readJsonBody(req, 65536)) as { product_ids?: unknown; productIds?: unknown } | null;
        res.setHeader("Cache-Control", "no-store");
        send(res, 200, await service.checkConsumerLinkability(principal, body?.product_ids ?? body?.productIds ?? []));
        return true;
      }
    }
    if (path === "/api/account/product-links/requests") {
      if (method === "GET") {
        const principal = await authenticate(req);
        res.setHeader("Cache-Control", "no-store");
        send(res, 200, await service.listConsumerLinkRequests(principal));
        return true;
      }
      if (method === "POST") {
        const principal = await authenticate(req);
        res.setHeader("Cache-Control", "no-store");
        send(res, 201, await service.createConsumerLinkRequest(principal, await readJsonBody(req, 65536)));
        return true;
      }
    }

    // Store product link governance routes
    if (path === "/api/merchant/store/product-links/settings" && method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.getStoreLinkSettings(await authenticate(req)));
      return true;
    }
    if (path === "/api/merchant/store/product-links/policy" && method === "PATCH") {
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.setStoreLinkPolicy(await authenticate(req), await readJsonBody(req, 65536)));
      return true;
    }
    const prodOverride = path.match(/^\/api\/merchant\/store\/product-links\/products\/([^/]+)\/policy$/u);
    if (prodOverride && method === "PUT") {
      res.setHeader("Cache-Control", "no-store");
      send(
        res,
        200,
        await service.setStoreProductLinkOverride(
          await authenticate(req),
          decodeURIComponent(prodOverride[1] || ""),
          await readJsonBody(req, 65536),
        ),
      );
      return true;
    }
    if (path === "/api/merchant/store/product-links/authorizations" && method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      send(
        res,
        200,
        await service.listStoreLinkAuthorizations(await authenticate(req), url.searchParams.get("status"), {
          q: url.searchParams.get("q"),
          limit: url.searchParams.get("limit"),
          cursor: url.searchParams.get("cursor"),
        }),
      );
      return true;
    }
    const authReview = path.match(/^\/api\/merchant\/store\/product-links\/authorizations\/([^/]+)$/u);
    if (authReview && method === "PATCH") {
      const result = await service.reviewStoreLinkAuthorization(
        await authenticate(req),
        decodeURIComponent(authReview[1] || ""),
        await readJsonBody(req, 65536),
        req.headers["idempotency-key"],
      );
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Idempotency-Replayed", result.replayed ? "true" : "false");
      send(res, 200, result);
      return true;
    }
    if (path === "/api/merchant/store/product-links/creations" && method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      send(
        res,
        200,
        await service.listStoreLinkedCreations(await authenticate(req), url.searchParams.get("limit"), {
          q: url.searchParams.get("q"),
          cursor: url.searchParams.get("cursor"),
        }),
      );
      return true;
    }
    const unlinkMatch = path.match(/^\/api\/merchant\/store\/product-links\/creations\/([^/]+)\/unlink$/u);
    if (unlinkMatch && method === "POST") {
      const result = await service.unlinkStoreCreationProducts(
        await authenticate(req),
        decodeURIComponent(unlinkMatch[1] || ""),
        await readJsonBody(req, 65536),
        req.headers["idempotency-key"],
      );
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Idempotency-Replayed", result.replayed ? "true" : "false");
      send(res, 200, result);
      return true;
    }

    return false;
  };
}
