import { readJsonBody, send } from "../http.mjs";

export function createAiRoutes({ aiEngine, requestUserId }) {
  return async function aiRoutes({ req, res, url }) {
    if (req.method !== "POST" || !url.pathname.startsWith("/api/ai/")) return false;

    if (url.pathname === "/api/ai/orchestrate") {
      const body = await readJsonBody(req);
      const input = body?.input || {};
      const userId = await requestUserId(req);
      if (body?.task === "guide") send(res, 200, await aiEngine.guide(input));
      else if (body?.task === "product-generation") send(res, 200, await aiEngine.generateProduct(input, userId));
      else if (body?.task === "display-generation") send(res, 200, await aiEngine.generateScene(input, userId));
      else throw Object.assign(new Error("不支持的 AI 任务类型"), { statusCode: 400 });
      return true;
    }
    if (url.pathname === "/api/ai/generations") {
      const userId = await requestUserId(req);
      send(res, 200, await aiEngine.generateProduct(await readJsonBody(req), userId));
      return true;
    }
    if (url.pathname === "/api/ai/scenes") {
      const userId = await requestUserId(req);
      send(res, 200, await aiEngine.generateScene(await readJsonBody(req), userId));
      return true;
    }
    return false;
  };
}
