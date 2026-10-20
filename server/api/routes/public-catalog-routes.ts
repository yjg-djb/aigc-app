import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

interface PublicCatalogRoutesService {
  listCategories(cursor: string | null,limit: string | null): Promise<unknown>;
  listProducts(cursor: string | null, limit: string | null): Promise<unknown>;
  storefront(storeId: string, cursor: string | null, limit: string | null): Promise<unknown>;
  productDetail(
    productId: string,
    variantCursor: string | null,
    variantLimit: string | null,
    reviewCursor: string | null,
    reviewLimit: string | null,
  ): Promise<unknown>;
  search(input: {
    readonly query: string | null;
    readonly type: string | null;
    readonly cursor: string | null;
    readonly limit: string | null;
    readonly authenticated: boolean;
  }): Promise<unknown>;
  marketExperience(cursor: string | null, limit: string | null): Promise<{
    readonly version: { readonly cache_version: string };
    readonly items: readonly unknown[];
    readonly next_cursor: string | null;
    readonly fallback: boolean;
  }>;
}

interface RouteContext {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly url: URL;
}

type SendResponse = (response: ServerResponse, status: number, payload: unknown) => void;

function sendMarketExperience(
  request: IncomingMessage,
  response: ServerResponse,
  payload: Awaited<ReturnType<PublicCatalogRoutesService["marketExperience"]>>,
): void {
  const body = JSON.stringify(payload);
  const representation = createHash("sha256").update(body,"utf8").digest("base64url").slice(0,22);
  const etag = `"market-${payload.version.cache_version}-${representation}"`;
  const headers = {
    ETag:etag,
    "Cache-Control":"public, max-age=60, stale-while-revalidate=300",
    "Access-Control-Expose-Headers":"ETag, X-Request-Id, X-Trace-Id, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After",
  };
  if (String(request.headers["if-none-match"] || "") === etag) {
    response.writeHead(304,headers);
    response.end();
    return;
  }
  response.writeHead(200,{ ...headers,"Content-Type":"application/json; charset=utf-8" });
  response.end(body);
}

export function createPublicCatalogRoutes(service: PublicCatalogRoutesService, send: SendResponse) {
  return async function publicCatalogRoutes({ req,res,url }: RouteContext): Promise<boolean> {
    if (req.method === "GET" && url.pathname === "/api/product-categories") {
      send(res,200,await service.listCategories(url.searchParams.get("cursor"),url.searchParams.get("limit")));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/products") {
      send(res,200,await service.listProducts(url.searchParams.get("cursor"),url.searchParams.get("limit")));
      return true;
    }
    const storefront = url.pathname.match(/^\/api\/stores\/([^/]+)\/storefront$/u);
    if (req.method === "GET" && storefront) {
      send(res,200,await service.storefront(decodeURIComponent(storefront[1] || ""),url.searchParams.get("cursor"),url.searchParams.get("limit")));
      return true;
    }
    const detail = url.pathname.match(/^\/api\/products\/([^/]+)\/detail$/u);
    if (req.method === "GET" && detail) {
      send(res,200,await service.productDetail(
        decodeURIComponent(detail[1] || ""),
        url.searchParams.get("variantCursor"),
        url.searchParams.get("variantLimit"),
        url.searchParams.get("reviewCursor"),
        url.searchParams.get("reviewLimit"),
      ));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/search") {
      send(res,200,await service.search({
        query:url.searchParams.get("q"),
        type:url.searchParams.get("type"),
        cursor:url.searchParams.get("cursor"),
        limit:url.searchParams.get("limit"),
        authenticated:Boolean(req.headers.authorization),
      }));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/market/experience") {
      sendMarketExperience(req,res,await service.marketExperience(
        url.searchParams.get("cursor"),
        url.searchParams.get("limit"),
      ));
      return true;
    }
    return false;
  };
}
