import { requestUserId } from "../auth.mjs";
import { readJsonBody, send } from "../http.mjs";
import {
  cancelGenerationAsset,
  generateAsset,
  getGenerationAssetStatus,
  guideProductDesign,
} from "../services/generation.mjs";
import {
  cancelDisplayGenerationSession,
  createDisplayGenerationSession,
  getDisplayGenerationSession,
  getLatestDisplayGenerationSession,
  queueDisplayGenerationAngle,
} from "../services/display-sessions.mjs";
import {
  analyzeDesignIntent,
  applyDesignCandidate,
  cancelDesignCandidate,
  createDesignSession,
  createDesignStrategies,
  generateDesignCandidate,
  getDesignSession,
  previewDesignContext,
  retryDesignCandidate,
  resetAppliedDesignCandidate,
} from "../services/design-pipeline.mjs";
import {
  getGenerationBudget,
  listRecentCreativeTemplates,
  recordCreativeTemplateUsage,
} from "../services/generation-billing.mjs";

export async function handleAiRoutes(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/ai/budget") {
    const userId = await requestUserId(req);
    return send(
      res,
      200,
      await getGenerationBudget(userId, url.searchParams.get("kind")),
    );
  }

  if (req.method === "GET" && url.pathname === "/api/ai/templates/recent") {
    const userId = await requestUserId(req);
    return send(
      res,
      200,
      await listRecentCreativeTemplates(
        userId,
        url.searchParams.get("limit"),
      ),
    );
  }

  if (req.method === "POST" && url.pathname === "/api/ai/templates/recent") {
    const userId = await requestUserId(req);
    return send(
      res,
      200,
      await recordCreativeTemplateUsage(userId, await readJsonBody(req)),
    );
  }

  if (req.method === "POST" && url.pathname === "/api/ai/display/sessions") {
    const userId = await requestUserId(req);
    return send(
      res,
      202,
      await createDisplayGenerationSession(await readJsonBody(req), userId),
    );
  }

  if (
    req.method === "GET"
    && url.pathname === "/api/ai/display/sessions/latest"
  ) {
    const userId = await requestUserId(req);
    return send(
      res,
      200,
      await getLatestDisplayGenerationSession(
        url.searchParams.get("workKey"),
        userId,
      ),
    );
  }

  const displayAngleRoute = url.pathname.match(
    /^\/api\/ai\/display\/sessions\/([^/]+)\/angles\/(front|side|back)$/,
  );
  if (req.method === "POST" && displayAngleRoute) {
    const userId = await requestUserId(req);
    return send(
      res,
      202,
      await queueDisplayGenerationAngle(
        decodeURIComponent(displayAngleRoute[1]),
        displayAngleRoute[2],
        userId,
      ),
    );
  }

  const displayCancelRoute = url.pathname.match(
    /^\/api\/ai\/display\/sessions\/([^/]+)\/cancel$/,
  );
  if (req.method === "POST" && displayCancelRoute) {
    const userId = await requestUserId(req);
    return send(
      res,
      200,
      await cancelDisplayGenerationSession(
        decodeURIComponent(displayCancelRoute[1]),
        userId,
      ),
    );
  }

  const displaySessionRoute = url.pathname.match(
    /^\/api\/ai\/display\/sessions\/([^/]+)$/,
  );
  if (req.method === "GET" && displaySessionRoute) {
    const userId = await requestUserId(req);
    return send(
      res,
      200,
      await getDisplayGenerationSession(
        decodeURIComponent(displaySessionRoute[1]),
        userId,
      ),
    );
  }

  if (req.method === "POST" && url.pathname === "/api/ai/design/context") {
    await requestUserId(req);
    return send(res, 200, await previewDesignContext(await readJsonBody(req)));
  }

  if (req.method === "POST" && url.pathname === "/api/ai/design/sessions") {
    const userId = await requestUserId(req);
    return send(res, 201, await createDesignSession(await readJsonBody(req), userId));
  }

  const sessionRoute = url.pathname.match(
    /^\/api\/ai\/design\/sessions\/([^/]+)\/(intent|strategies|generate|retry|cancel|apply|reset)$/,
  );
  if (req.method === "POST" && sessionRoute) {
    const userId = await requestUserId(req);
    const sessionId = decodeURIComponent(sessionRoute[1]);
    const action = sessionRoute[2];
    if (action === "cancel") {
      return send(res, 200, await cancelDesignCandidate(sessionId, userId));
    }
    const input = await readJsonBody(req);
    if (action === "intent") {
      return send(res, 200, await analyzeDesignIntent(sessionId, input, userId));
    }
    if (action === "strategies") {
      return send(res, 200, await createDesignStrategies(sessionId, userId));
    }
    if (action === "apply") {
      return send(res, 200, await applyDesignCandidate(sessionId, input, userId));
    }
    if (action === "reset") {
      return send(res, 200, await resetAppliedDesignCandidate(sessionId, userId));
    }
    if (action === "retry") {
      return send(res, 202, await retryDesignCandidate(sessionId, input, userId));
    }
    return send(res, 202, await generateDesignCandidate(sessionId, input, userId));
  }

  const sessionDetailRoute = url.pathname.match(
    /^\/api\/ai\/design\/sessions\/([^/]+)$/,
  );
  if (req.method === "GET" && sessionDetailRoute) {
    const userId = await requestUserId(req);
    return send(
      res,
      200,
      await getDesignSession(decodeURIComponent(sessionDetailRoute[1]), userId),
    );
  }

  const generationDetailRoute = url.pathname.match(
    /^\/api\/ai\/generations\/([^/]+)$/,
  );
  if (req.method === "GET" && generationDetailRoute) {
    const userId = await requestUserId(req);
    return send(
      res,
      200,
      await getGenerationAssetStatus(
        decodeURIComponent(generationDetailRoute[1]),
        userId,
      ),
    );
  }

  const generationCancelRoute = url.pathname.match(
    /^\/api\/ai\/generations\/([^/]+)\/cancel$/,
  );
  if (req.method === "POST" && generationCancelRoute) {
    const userId = await requestUserId(req);
    return send(
      res,
      200,
      await cancelGenerationAsset(
        decodeURIComponent(generationCancelRoute[1]),
        userId,
      ),
    );
  }

  if (req.method === "POST" && url.pathname === "/api/ai/orchestrate") {
    const userId = await requestUserId(req);
    const body = await readJsonBody(req);
    const input = body?.input || {};
    if (body?.task === "guide") return send(res, 200, await guideProductDesign(input, userId));
    if (body?.task === "product-generation") return send(res, 202, await generateAsset(input, "product", userId));
    if (body?.task === "display-generation") return send(res, 202, await generateAsset(input, "scene", userId));
    throw Object.assign(new Error("不支持的 AI 任务类型"), { statusCode: 400 });
  }
  if (req.method === "POST" && url.pathname === "/api/ai/generations") {
    const userId = await requestUserId(req);
    return send(res, 202, await generateAsset(await readJsonBody(req), "product", userId));
  }
  if (req.method === "POST" && url.pathname === "/api/ai/scenes") {
    const userId = await requestUserId(req);
    return send(res, 202, await generateAsset(await readJsonBody(req), "scene", userId));
  }
  return false;
}
