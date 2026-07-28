import { readJsonBody, send } from "../http.mjs";

export function createCreationRoutes({ creationService, requestUserId }) {
  return async function creationRoutes({ req, res, url }) {
    if (url.pathname !== "/api/creations") return false;
    const userId = await requestUserId(req);
    if (req.method === "GET") {
      send(res, 200, { items:await creationService.list(userId) });
      return true;
    }
    if (req.method === "POST") {
      const { payload } = await readJsonBody(req);
      send(res, 201, await creationService.save(userId, payload));
      return true;
    }
    return false;
  };
}
