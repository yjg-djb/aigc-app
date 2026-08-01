import { requirePlatformPermission } from "../auth.mjs";
import { readJsonBody, send } from "../http.mjs";
import { apiLogger } from "../observability.mjs";
import {
  getExperienceObservabilitySnapshot,
  normalizeClientTelemetryBatch,
  recordClientTelemetryBatch,
} from "../services/experience-observability.mjs";
import {
  loadPersistentExperienceSnapshot,
  persistExperienceMetricBatch,
  persistSloAlertTransitions,
} from "../services/experience-observability-store.mjs";

const defaultStore = {
  loadSnapshot:loadPersistentExperienceSnapshot,
  persistBatch:persistExperienceMetricBatch,
  persistSloTransitions:persistSloAlertTransitions,
};

function persistenceFallbackSnapshot() {
  const snapshot = getExperienceObservabilitySnapshot();
  return {
    ...snapshot,
    status:"attention",
    issues:[...snapshot.issues,"persistent_storage_unavailable"],
    slo:{
      ...snapshot.slo,
      status:snapshot.slo.status === "critical" ? "critical" : "warning",
      warningCount:snapshot.slo.warningCount + 1,
      evaluatedCount:snapshot.slo.evaluatedCount + 1,
      objectives:[
        ...snapshot.slo.objectives,
        {
          code:"persistent_storage",
          label:"持久化观测存储",
          actual:0,
          target:1,
          unit:"count",
          status:"warning",
        },
      ],
    },
  };
}

export async function handleClientTelemetryRoutes(
  req,
  res,
  url,
  store = defaultStore,
) {
  if (req.method === "POST" && url.pathname === "/api/telemetry/client") {
    if (!String(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
      throw Object.assign(new Error("体验指标必须使用 JSON 提交"), {
        statusCode:415,
        code:"CLIENT_TELEMETRY_CONTENT_TYPE_INVALID",
      });
    }
    const batch = normalizeClientTelemetryBatch(await readJsonBody(req, 24 * 1024));
    const accepted = recordClientTelemetryBatch(batch);
    let storage = "process_memory";
    try {
      const persisted = await store.persistBatch(batch, {
        requestId:req.requestId,
      });
      storage = persisted?.storage || storage;
    } catch (error) {
      apiLogger.warn("client_telemetry_persistence_failed", {
        request_id:req.requestId,
        error_code:error?.code || "unknown",
      });
    }
    const metricCounts = {};
    const routeGroups = new Set();
    for (const event of batch.events) {
      metricCounts[event.name] = (metricCounts[event.name] || 0) + 1;
      routeGroups.add(event.route_group);
    }
    apiLogger.info("client_telemetry_batch_received", {
      request_id:req.requestId,
      event_count:accepted,
      storage,
      metric_counts:metricCounts,
      route_groups:[...routeGroups].sort(),
    });
    return send(res, 202, { accepted });
  }

  if (req.method === "GET" && url.pathname === "/api/admin/operations/experience") {
    await requirePlatformPermission(req, "platform.observability.read");
    try {
      const persistentSnapshot = await store.loadSnapshot();
      if (persistentSnapshot) {
        try {
          const transitions = await store.persistSloTransitions(
            persistentSnapshot,
          );
          apiLogger.info("observability_slo_evaluated", {
            request_id:req.requestId,
            deployment_scope:persistentSnapshot.deploymentScope,
            slo_status:persistentSnapshot.slo.status,
            alert_transitions:transitions,
          });
        } catch (error) {
          apiLogger.warn("observability_alert_transition_failed", {
            request_id:req.requestId,
            error_code:error?.code || "unknown",
          });
        }
        return send(res, 200, persistentSnapshot);
      }
      return send(res, 200, getExperienceObservabilitySnapshot());
    } catch (error) {
      apiLogger.warn("observability_persistent_snapshot_failed", {
        request_id:req.requestId,
        error_code:error?.code || "unknown",
      });
      return send(res, 200, persistenceFallbackSnapshot());
    }
  }
  return false;
}
