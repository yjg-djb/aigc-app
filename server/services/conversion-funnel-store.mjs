import crypto from "node:crypto";

import {
  AI_WORKER_DEPLOYMENT_SCOPE,
  APP_RELEASE_SHA,
  configured,
} from "../config.mjs";
import { supabaseRequest, supabaseRpc } from "../repositories/data.mjs";
import {
  projectConversionFunnelSnapshot,
  SERVER_EVENT_NAMES,
} from "./conversion-funnel.mjs";

const WINDOW_DAYS = 30;
function deploymentScope() {
  return AI_WORKER_DEPLOYMENT_SCOPE || "default";
}

function eventHash(eventName, sourceType, sourceId) {
  return crypto.createHash("sha256").update([
    deploymentScope(),
    eventName,
    String(sourceType || "event").slice(0, 40),
    String(sourceId || "").slice(0, 512),
  ].join(":"), "utf8").digest("hex");
}

export async function accountHasAnalyticsConsent(userId) {
  if (!configured.database || !userId) return false;
  const rows = await supabaseRequest("account_preferences", {
    query:`?select=analytics_consent&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
  });
  return rows?.[0]?.analytics_consent === true;
}

export async function persistClientConversionBatch(
  batch,
  { receivedAt = Date.now(),userId = null } = {},
) {
  if (!configured.database || !userId) return { storage:"disabled",persisted:0 };
  const persisted = await supabaseRpc("record_client_conversion_funnel_batch_v1", {
    p_user_id:userId,
    p_deployment_scope:deploymentScope(),
    p_release_sha:APP_RELEASE_SHA || null,
    p_events:batch.events,
    p_received_at:new Date(receivedAt).toISOString(),
  });
  return { storage:"database",persisted:Math.max(0, Number(persisted || 0)) };
}

export async function recordTrustedConversionEvent({
  eventName,
  userId,
  sourceId,
  sourceType,
}) {
  if (!configured.database || !SERVER_EVENT_NAMES.has(eventName)) return false;
  const recorded = await supabaseRpc("record_trusted_conversion_funnel_event_v1", {
    p_user_id:userId,
    p_deployment_scope:deploymentScope(),
    p_release_sha:APP_RELEASE_SHA || null,
    p_event_name:eventName,
    p_source_event_hash:eventHash(eventName, sourceType, sourceId),
    p_received_at:new Date().toISOString(),
  });
  return recorded === true || recorded?.[0] === true;
}

export async function loadConversionFunnelSnapshot(windowDays = WINDOW_DAYS) {
  if (!configured.database) {
    return projectConversionFunnelSnapshot({}, deploymentScope());
  }
  const rollup = await supabaseRpc("get_conversion_funnel_rollup_for_scope", {
    p_deployment_scope:deploymentScope(),
    p_window_days:Math.min(90, Math.max(1, Math.trunc(Number(windowDays || WINDOW_DAYS)))),
  });
  return projectConversionFunnelSnapshot(rollup, deploymentScope());
}
