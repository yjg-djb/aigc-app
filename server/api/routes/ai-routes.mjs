import { readJsonBody, send } from "../http.mjs";

export function createAiRoutes({ generateAsset, guideProductDesign, requestUserId }) {
  return async function aiRoutes({ req, res, url }) {
    if (req.method !== "POST" || !url.pathname.startsWith("/api/ai/")) return false;

    if (url.pathname === "/api/ai/orchestrate") {
      const body = await readJsonBody(req);
      const input = body?.input || {};
      const userId = await requestUserId(req);
      if (body?.task === "guide") send(res, 200, await guideProductDesign(input));
      else if (body?.task === "product-generation") send(res, 200, await generateAsset(input, "product", userId));
      else if (body?.task === "display-generation") send(res, 200, await generateAsset(input, "scene", userId));
      else throw Object.assign(new Error("不支持的 AI 任务类型"), { statusCode: 400 });
      return true;
    }
    if (url.pathname === "/api/ai/generations") {
      const userId = await requestUserId(req);
      send(res, 200, await generateAsset(await readJsonBody(req), "product", userId));
      return true;
    }
    if (url.pathname === "/api/ai/scenes") {
      const userId = await requestUserId(req);
      send(res, 200, await generateAsset(await readJsonBody(req), "scene", userId));
      return true;
    }
    return false;
  };
}
