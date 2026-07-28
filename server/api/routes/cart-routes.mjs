import { readJsonBody, send } from "../http.mjs";

export function createCartRoutes({ cartService, requestUserId }) {
  return async function cartRoutes({ req, res, url }) {
    if (!url.pathname.startsWith("/api/cart")) return false;
    const userId = await requestUserId(req);

    if (url.pathname === "/api/cart" && req.method === "GET") {
      send(res, 200, { items:await cartService.list(userId) });
      return true;
    }
    if (url.pathname === "/api/cart" && req.method === "POST") {
      const result = await cartService.add(userId, await readJsonBody(req));
      send(res, result.status, result.item);
      return true;
    }
    if (url.pathname.startsWith("/api/cart/product/") && req.method === "DELETE") {
      const productId = decodeURIComponent(url.pathname.slice("/api/cart/product/".length));
      await cartService.removeProduct(userId, productId);
      send(res, 200, { ok:true });
      return true;
    }
    if (url.pathname.startsWith("/api/cart/")) {
      const itemId = decodeURIComponent(url.pathname.slice("/api/cart/".length));
      if (req.method === "DELETE") {
        await cartService.remove(userId, itemId);
        send(res, 200, { ok:true });
        return true;
      }
      if (req.method === "PATCH") {
        send(res, 200, await cartService.update(userId, itemId, await readJsonBody(req)));
        return true;
      }
    }
    return false;
  };
}
