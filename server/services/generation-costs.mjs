import crypto from "node:crypto";
import {
  AI_COST_CURRENCY,
  configured,
  IMAGE_AI_PROVIDER,
  selectedImageEstimatedCostMicros,
} from "../config.mjs";
import {
  readLocalDb,
  supabaseRequest,
  writeLocalDb,
} from "../repositories/data.mjs";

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

export function markGenerationProviderInvoked(event) {
  return updateCostEvent(event, {
    provider_invoked: true,
    estimated_cost_micros: selectedImageEstimatedCostMicros,
  });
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
