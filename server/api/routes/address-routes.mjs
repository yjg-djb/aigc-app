import { readJsonBody, send } from "../http.mjs";

export function createAddressRoutes({ addressService, requestUserId }) {
  return async function addressRoutes({ req, res, url }) {
    if (url.pathname !== "/api/addresses") return false;
    const userId = await requestUserId(req);
    if (req.method === "GET") {
      send(res, 200, { items:await addressService.list(userId) });
      return true;
    }
    if (req.method === "POST") {
      send(res, 201, await addressService.create(userId, await readJsonBody(req)));
      return true;
    }
    return false;
  };
}
