import { readJsonBody, send } from "../http.mjs";

export function createStoreRoutes({ requirePlatformAdmin, requestUserId, storeService }) {
  return async function storeRoutes({ req, res, url }) {
    if (url.pathname === "/api/store-application") {
      const userId = await requestUserId(req);
      if (req.method === "GET") {
        send(res, 200, { store:await storeService.getApplication(userId) });
        return true;
      }
      if (req.method === "POST") {
        const result = await storeService.submitApplication(userId, await readJsonBody(req));
        send(res, result.status, result.item);
        return true;
      }
      return false;
    }
    if (url.pathname === "/api/admin/store-applications" && req.method === "GET") {
      await requirePlatformAdmin(req);
      send(res, 200, { items:await storeService.listApplications(url.searchParams.get("status")) });
      return true;
    }
    if (url.pathname.startsWith("/api/admin/store-applications/") && req.method === "PATCH") {
      const admin = await requirePlatformAdmin(req);
      const storeId = decodeURIComponent(url.pathname.slice("/api/admin/store-applications/".length));
      send(res, 200, await storeService.reviewApplication(admin, storeId, await readJsonBody(req)));
      return true;
    }
    return false;
  };
}
