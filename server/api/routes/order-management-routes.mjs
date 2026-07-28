import { readJsonBody, send } from "../http.mjs";

function routeId(pathname, prefix) {
  return decodeURIComponent(pathname.slice(prefix.length));
}

export function createOrderManagementRoutes({
  orderService,
  requirePlatformAdmin,
  requireStoreManager,
}) {
  return async function orderManagementRoutes({ req, res, url }) {
    if (url.pathname === "/api/merchant/orders" && req.method === "GET") {
      const { store } = await requireStoreManager(req);
      send(res, 200, { items:await orderService.listStore(store, url.searchParams.get("status") || "all") });
      return true;
    }
    if (url.pathname.startsWith("/api/merchant/orders/") && req.method === "PATCH") {
      const { user, store } = await requireStoreManager(req);
      const fulfillmentId = routeId(url.pathname, "/api/merchant/orders/");
      send(res, 200, await orderService.transitionStore(user, store, fulfillmentId, await readJsonBody(req)));
      return true;
    }
    if (url.pathname === "/api/admin/orders" && req.method === "GET") {
      await requirePlatformAdmin(req);
      send(res, 200, { items:await orderService.listAdmin(url.searchParams.get("status") || "all") });
      return true;
    }
    if (url.pathname.startsWith("/api/admin/orders/") && req.method === "PATCH") {
      const admin = await requirePlatformAdmin(req);
      const orderId = routeId(url.pathname, "/api/admin/orders/");
      send(res, 200, await orderService.transitionAdmin(admin, orderId, await readJsonBody(req)));
      return true;
    }
    return false;
  };
}
