import { readJsonBody, send } from "../http.mjs";

export function createOrderRoutes({ orderService, requestUserId }) {
  return async function orderRoutes({ req, res, url }) {
    if (url.pathname !== "/api/orders") return false;
    const userId = await requestUserId(req);
    if (req.method === "GET") {
      send(res, 200, { items:await orderService.list(userId) });
      return true;
    }
    if (req.method === "POST") {
      const result = await orderService.submit(userId, await readJsonBody(req), req.headers["idempotency-key"]);
      send(res, result.status, result.item);
      return true;
    }
    return false;
  };
}
