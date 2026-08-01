import { requestUser, requirePlatformPermission } from "../auth.mjs";
import { readJsonBody, send } from "../http.mjs";
import { apiLogger } from "../observability.mjs";
import { normalizeClientConversionBatch } from "../services/conversion-funnel.mjs";
import {
  accountHasAnalyticsConsent,
  loadConversionFunnelSnapshot,
  persistClientConversionBatch,
} from "../services/conversion-funnel-store.mjs";

const defaultDependencies = {
  authorizeAdmin:request => requirePlatformPermission(request, "platform.observability.read"),
  hasConsent:accountHasAnalyticsConsent,
  loadSnapshot:loadConversionFunnelSnapshot,
  persistBatch:persistClientConversionBatch,
  resolveUser:requestUser,
};

export async function handleConversionFunnelRoutes(
  req,
  res,
  url,
  dependencies = defaultDependencies,
) {
  if (req.method === "POST" && url.pathname === "/api/telemetry/funnel") {
    if (!String(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
      throw Object.assign(new Error("转化事件必须使用 JSON 提交"), {
        statusCode:415,
        code:"CONVERSION_FUNNEL_CONTENT_TYPE_INVALID",
      });
    }
    const user = await dependencies.resolveUser(req);
    const batch = normalizeClientConversionBatch(await readJsonBody(req, 24 * 1024));
    const consent = await dependencies.hasConsent(user.id);
    if (!consent) return send(res, 202, { accepted:0 });
    try {
      const persisted = await dependencies.persistBatch(batch, {
        requestId:req.requestId,
        userId:user.id,
      });
      const accepted = Math.max(0, Number(persisted?.persisted || 0));
      apiLogger.info("conversion_funnel_batch_received", {
        request_id:req.requestId,
        event_count:accepted,
        event_names:[...new Set(batch.events.map(event => event.name))].sort(),
        route_groups:[...new Set(batch.events.map(event => event.route_group))].sort(),
        storage:persisted?.storage || "unknown",
      });
      return send(res, 202, { accepted });
    } catch (error) {
      apiLogger.warn("conversion_funnel_persistence_failed", {
        request_id:req.requestId,
        error_code:error?.code || "unknown",
      });
      return send(res, 202, { accepted:0 });
    }
  }

  if (req.method === "GET" && url.pathname === "/api/admin/operations/funnel") {
    await dependencies.authorizeAdmin(req);
    return send(res, 200, await dependencies.loadSnapshot(
      url.searchParams.get("windowDays") || 30,
    ));
  }

  return false;
}
