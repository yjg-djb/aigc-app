import { readJsonBody, send } from "../http.mjs";

export function createNotificationRoutes({ notificationService, requestUserId }) {
  return async function notificationRoutes({ req, res, url }) {
    if (!url.pathname.startsWith("/api/notifications")) return false;
    const userId = await requestUserId(req);
    if (url.pathname === "/api/notifications" && req.method === "GET") {
      send(res, 200, { items:await notificationService.list(userId) });
      return true;
    }
    if (url.pathname === "/api/notifications/read" && req.method === "PATCH") {
      const body = await readJsonBody(req);
      send(res, 200, await notificationService.markRead(userId, body.ids));
      return true;
    }
    return false;
  };
}
