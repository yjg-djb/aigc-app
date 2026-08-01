import crypto from "node:crypto";
import {
  AI_COST_CURRENCY,
  AI_WORKER_DEPLOYMENT_SCOPE,
  configured,
  IMAGE_AI_PROVIDER,
  selectedImageEstimatedCostMicros,
} from "../config.mjs";
import {
  readLocalDb,
  supabaseRequest,
  writeLocalDb,
} from "../repositories/data.mjs";
import { settleGenerationCredits } from "./generation-billing.mjs";

function eventPatch(details = {}) {
  return Object.fromEntries(
    Object.entries(details).filter(([, value]) => value !== undefined),
  );
}

async function updateCostEvent(event, patch) {
  const nextPatch = {
    ...eventPatch(patch),
    updated_at: new Date().toISOString(),
  };
  if (configured.database) {
    const rows = await supabaseRequest("generation_cost_events", {
      method: "PATCH",
      query: `?id=eq.${encodeURIComponent(event.id)}`,
      body: nextPatch,
      prefer: "return=representation",
    });
    if (!rows?.[0]) {
      throw Object.assign(new Error("生成成本审计事件不存在"), {
        statusCode: 500,
      });
    }
    return rows[0];
  }

  const db = await readLocalDb();
  const index = db.generationCostEvents.findIndex(item => item.id === event.id);
  if (index < 0) {
    throw Object.assign(new Error("生成成本审计事件不存在"), {
      statusCode: 500,
    });
  }
  db.generationCostEvents[index] = {
    ...db.generationCostEvents[index],
    ...nextPatch,
  };
  await writeLocalDb(db);
  return db.generationCostEvents[index];
}

export async function startGenerationCostEvent(job) {
  const now = new Date().toISOString();
  const record = {
    id: crypto.randomUUID(),
    generation_id: job.id,
    user_id: job.user_id,
    attempt_count: Number(job.attempt_count),
    provider: IMAGE_AI_PROVIDER,
    model: job.model,
    status: "started",
    provider_invoked: false,
    provider_request_id: null,
    estimated_cost_micros: 0,
    currency: AI_COST_CURRENCY,
    deployment_scope: AI_WORKER_DEPLOYMENT_SCOPE,
    metadata: {
      generationKind: job.input?.generationKind || "unknown",
      designSessionId: job.input?.designSessionId || null,
    },
    started_at: now,
    updated_at: now,
    completed_at: null,
  };

  if (configured.database) {
    const rows = await supabaseRequest("generation_cost_events", {
      method: "POST",
      query: "?on_conflict=generation_id,attempt_count",
      body: record,
      prefer: "resolution=ignore-duplicates,return=representation",
    });
    if (rows?.[0]) return rows[0];
    const existing = await supabaseRequest("generation_cost_events", {
      query: `?select=*&generation_id=eq.${encodeURIComponent(job.id)}&attempt_count=eq.${record.attempt_count}&limit=1`,
    });
    if (existing?.[0]) return existing[0];
    throw Object.assign(new Error("无法创建生成成本审计事件"), {
      statusCode: 500,
    });
  }

  const db = await readLocalDb();
  const existing = db.generationCostEvents.find(
    item => item.generation_id === job.id
      && Number(item.attempt_count) === record.attempt_count,
  );
  if (existing) return existing;
  db.generationCostEvents = [
    record,
    ...(db.generationCostEvents || []),
  ].slice(0, 1000);
  await writeLocalDb(db);
  return record;
}

export async function markGenerationProviderInvoked(event) {
  const updated = await updateCostEvent(event, {
    provider_invoked: true,
    estimated_cost_micros: selectedImageEstimatedCostMicros,
  });
  Object.assign(event, updated);
  return event;
}

export function finishGenerationCostEvent(event, status, details = {}) {
  return updateCostEvent(event, {
    status,
    provider_request_id: details.providerRequestId || null,
    metadata: {
      ...event.metadata,
      ...(details.errorCode ? { errorCode: details.errorCode } : {}),
    },
    completed_at: new Date().toISOString(),
  });
}

export async function reconcileRecoveredGenerationCost(job) {
  let event;
  if (configured.database) {
    const rows = await supabaseRequest("generation_cost_events", {
      query: `?select=*&generation_id=eq.${encodeURIComponent(job.id)}&attempt_count=eq.${Number(job.attempt_count || 0)}&status=eq.started&limit=1`,
    });
    event = rows?.[0] || null;
  } else {
    const db = await readLocalDb();
    event = (db.generationCostEvents || []).find(item => (
      item.generation_id === job.id
      && Number(item.attempt_count) === Number(job.attempt_count || 0)
      && item.status === "started"
    )) || null;
  }

  const finalStatus = job.status === "cancelled" ? "cancelled" : "timeout";
  if (event) {
    await finishGenerationCostEvent(event, finalStatus, {
      errorCode: finalStatus === "timeout" ? "WORKER_STALE_TIMEOUT" : undefined,
    });
  }
  return settleGenerationCredits({
    generationId: job.id,
    attemptCount: Number(job.attempt_count || 0) || null,
    providerInvoked: Boolean(event?.provider_invoked),
    finalStatus,
  });
}
