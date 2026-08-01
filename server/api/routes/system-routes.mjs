import { send } from "../http.mjs";

export function createSystemRoutes(health) {
  return async function systemRoutes({ req, res, url }) {
    if (req.method !== "GET" || url.pathname !== "/api/health") return false;
    send(res, 200, typeof health === "function" ? await health() : health);
    return true;
  };
}
