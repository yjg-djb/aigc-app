import {
  AI_WORKER_DEPLOYMENT_SCOPE,
  AI_WORKER_STALE_MS,
  APP_RELEASE_SHA,
  configured,
} from "../config.mjs";
import { supabaseRequest, supabaseRpc } from "../repositories/data.mjs";
import {
  getExperienceObservabilitySnapshotFromRollup,
} from "./experience-observability.mjs";

const METRIC_RETENTION_DAYS = 7;
const WINDOW_MINUTES = 15;

function eventRecord(event, { requestId,receivedAt }) {
  return {
    deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
    release_sha:APP_RELEASE_SHA || null,
    request_id:requestId || null,
    schema_version:1,
    metric_name:event.name,
    route_group:event.route_group,
    api_surface:event.api_surface || null,
    outcome:event.outcome || null,
    metric_value:event.value,
    rating:event.rating,
    received_at:new Date(receivedAt).toISOString(),
  };
}
export async function persistExperienceMetricBatch(
  batch,
  { requestId = null,receivedAt = Date.now() } = {},
) {
  if (!configured.database) return { storage:"process_memory",persisted:0 };
  const records = batch.events.map(event => eventRecord(event, {
    requestId,
    receivedAt,
  }));
  await supabaseRequest("experience_metric_events", {
    method:"POST",
    body:records,
    prefer:"return=minimal",
  });
  return { storage:"database",persisted:records.length };
}

export async function loadPersistentExperienceSnapshot() {
  if (!configured.database) return null;
  const rollup = await supabaseRpc(
    "get_experience_observability_rollup_for_scope",
    {
      p_deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
      p_window_minutes:WINDOW_MINUTES,
      p_worker_stale_seconds:Math.ceil(AI_WORKER_STALE_MS / 1000),
    },
  );
  return getExperienceObservabilitySnapshotFromRollup(rollup, {
    releaseSha:APP_RELEASE_SHA || null,
    retentionDays:METRIC_RETENTION_DAYS,
  });
}

function latestAlertStates(rows) {
  const latest = new Map();
  for (const row of rows || []) {
    if (!latest.has(row.alert_code)) latest.set(row.alert_code, row);
  }
  return latest;
}

export async function persistSloAlertTransitions(snapshot, now = Date.now()) {
  if (!configured.database || snapshot.storage !== "database") return 0;
  const encodedScope = encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE);
  const rows = await supabaseRequest("platform_observability_alert_events", {
    query:`?select=alert_code,severity,state,observed_at&deployment_scope=eq.${encodedScope}&order=observed_at.desc&limit=200`,
  });
  const latest = latestAlertStates(rows);
  const bucket = Math.floor(now / (5 * 60 * 1000));
  const transitions = [];
  for (const objective of snapshot.slo.objectives) {
    if (objective.status === "insufficient_data") continue;
    const previous = latest.get(objective.code);
    const open = objective.status === "warning" || objective.status === "critical";
    const nextState = open ? "open" : "recovered";
    const severity = open
      ? objective.status
      : previous?.severity || "warning";
    if (open && previous?.state === "open" && previous?.severity === severity) continue;
    if (!open && previous?.state !== "open") continue;
    transitions.push({
      deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
      release_sha:APP_RELEASE_SHA || null,
      alert_code:objective.code,
      severity,
      state:nextState,
      actual_value:objective.actual,
      target_value:objective.target,
      unit:objective.unit,
      source_event_key:[
        AI_WORKER_DEPLOYMENT_SCOPE,
        objective.code,
        nextState,
        severity,
        bucket,
      ].join(":"),
      observed_at:new Date(now).toISOString(),
    });
  }
  if (!transitions.length) return 0;
  await supabaseRequest("platform_observability_alert_events", {
    method:"POST",
    query:"?on_conflict=source_event_key",
    body:transitions,
    prefer:"resolution=ignore-duplicates,return=minimal",
  });
  return transitions.length;
}
