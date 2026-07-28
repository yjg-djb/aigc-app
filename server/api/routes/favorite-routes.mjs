import { readJsonBody, send } from "../http.mjs";

export function createFavoriteRoutes({ favoriteService, requestUserId }) {
  return async function favoriteRoutes({ req, res, url }) {
    if (url.pathname === "/api/favorites") {
      const userId = await requestUserId(req);
      if (req.method === "GET") {
        send(res, 200, { items:await favoriteService.list(userId) });
        return true;
      }
      if (req.method === "POST") {
        const { productId } = await readJsonBody(req);
        send(res, 201, await favoriteService.add(userId, productId));
        return true;
      }
      return false;
    }
    if (url.pathname.startsWith("/api/favorites/") && req.method === "DELETE") {
      const userId = await requestUserId(req);
      const productId = decodeURIComponent(url.pathname.slice("/api/favorites/".length));
      await favoriteService.remove(userId, productId);
      send(res, 200, { ok:true });
      return true;
    }
    return false;
  };
}
