import { requirePlatformAdmin } from "../auth.mjs";
import { send } from "../http.mjs";
import {
  getAiOperationsHealth,
} from "../services/operations.mjs";

export async function handleOperationsRoutes(req, res, url) {
  if (
    req.method === "GET"
    && url.pathname === "/api/admin/operations/ai"
  ) {
    await requirePlatformAdmin(req);
    return send(res, 200, await getAiOperationsHealth());
  }
  return false;
}
