import { readJsonBody, send } from "../http.mjs";

export function createCatalogRoutes({
  catalogService,
  requestUser,
  requirePlatformAdmin,
  requireStoreManager,
  storeService,
}) {
  return async function catalogRoutes({ req, res, url }) {
    if (url.pathname === "/api/admin/product-reviews" && req.method === "GET") {
      await requirePlatformAdmin(req);
      send(res, 200, { items:await catalogService.listReviews(url.searchParams.get("status") || "pending_review") });
      return true;
    }
    if (url.pathname.startsWith("/api/admin/product-reviews/") && req.method === "PATCH") {
      const admin = await requirePlatformAdmin(req);
      const productId = decodeURIComponent(url.pathname.slice("/api/admin/product-reviews/".length));
      send(res, 200, await catalogService.review(admin, productId, await readJsonBody(req)));
      return true;
    }
    if (url.pathname === "/api/products" && req.method === "GET") {
      send(res, 200, { items:await catalogService.listActive(),next_cursor:null });
      return true;
    }
    if (url.pathname === "/api/merchant/store" && req.method === "GET") {
      send(res, 200, { store:await storeService.findManaged(await requestUser(req)) });
      return true;
    }
    if (url.pathname === "/api/merchant/products" && req.method === "GET") {
      const { store } = await requireStoreManager(req);
      send(res, 200, { items:await catalogService.listMerchantProducts(store) });
      return true;
    }

    const variantRoute = url.pathname.match(/^\/api\/merchant\/products\/([^/]+)\/variants(?:\/([^/]+))?$/);
    if (variantRoute) {
      const { store } = await requireStoreManager(req);
      const productId = decodeURIComponent(variantRoute[1]);
      const variantId = variantRoute[2] ? decodeURIComponent(variantRoute[2]) : "";
      if (req.method === "GET" && !variantId) send(res, 200, { items:await catalogService.listVariants(store, productId) });
      else if (req.method === "POST" && !variantId) send(res, 201, await catalogService.createVariant(store, productId, await readJsonBody(req)));
      else if (req.method === "PATCH" && variantId) send(res, 200, await catalogService.updateVariant(store, productId, variantId, await readJsonBody(req)));
      else if (req.method === "DELETE" && variantId) send(res, 200, await catalogService.deleteVariant(store, productId, variantId));
      else send(res, 405, { message:"规格接口不支持当前操作" });
      return true;
    }
    if (url.pathname.startsWith("/api/merchant/products/") && req.method === "PATCH") {
      const { store } = await requireStoreManager(req);
      const productId = decodeURIComponent(url.pathname.slice("/api/merchant/products/".length));
      send(res, 200, await catalogService.updateMerchantProduct(store, productId, await readJsonBody(req)));
      return true;
    }
    if (url.pathname === "/api/products/assets" && req.method === "POST") {
      const { store } = await requireStoreManager(req);
      send(res, 201, await catalogService.storeProductImage(store, await readJsonBody(req, 9 * 1024 * 1024)));
      return true;
    }
    if (url.pathname === "/api/products" && req.method === "POST") {
      const { store } = await requireStoreManager(req);
      send(res, 201, await catalogService.createProduct(store, await readJsonBody(req)));
      return true;
    }
    if (url.pathname === "/api/products/import" && req.method === "POST") {
      const { store } = await requireStoreManager(req);
      const body = await readJsonBody(req);
      send(res, 201, await catalogService.importProducts(store, body.items));
      return true;
    }
    return false;
  };
}
