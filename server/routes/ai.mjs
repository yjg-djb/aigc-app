import { requestUserId } from "../auth.mjs";
import { readJsonBody, send } from "../http.mjs";
import { generateAsset, guideProductDesign } from "../services/generation.mjs";

export async function handleAiRoutes(req, res, url) {
  if (req.method === "POST" && url.pathname === "/api/ai/orchestrate") {
    const body = await readJsonBody(req);
    const input = body?.input || {};
    if (body?.task === "guide") return send(res, 200, await guideProductDesign(input));
    const userId = await requestUserId(req);
    if (body?.task === "product-generation") return send(res, 200, await generateAsset(input, "product", userId));
    if (body?.task === "display-generation") return send(res, 200, await generateAsset(input, "scene", userId));
    throw Object.assign(new Error("不支持的 AI 任务类型"), { statusCode: 400 });
  }
  if (req.method === "POST" && url.pathname === "/api/ai/generations") {
    const userId = await requestUserId(req);
    return send(res, 200, await generateAsset(await readJsonBody(req), "product", userId));
  }
  if (req.method === "POST" && url.pathname === "/api/ai/scenes") {
    const userId = await requestUserId(req);
    return send(res, 200, await generateAsset(await readJsonBody(req), "scene", userId));
  }
  return false;
}
