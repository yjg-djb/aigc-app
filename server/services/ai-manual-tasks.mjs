import crypto from "node:crypto";
import {
  AI_WORKER_DEPLOYMENT_SCOPE,
  configured,
} from "../config.mjs";
import {
  readLocalDb,
  writeLocalDb,
} from "../repositories/data.mjs";

const ACTIVE_MANUAL_TASK_STATUSES = new Set(["open", "in_progress"]);

function openTaskRecord({
  taskType,
  sourceType,
  sourceId,
  generationId = null,
  safetyEventId = null,
  userId = null,
  title,
  priority,
  reason,
  createdAt,
}) {
  const now = createdAt || new Date().toISOString();
  return {
    id:crypto.randomUUID(),
    deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
    task_type:taskType,
    source_type:sourceType,
    source_id:sourceId,
    generation_id:generationId,
    safety_event_id:safetyEventId,
    user_id:userId,
    title,
    priority,
    status:"open",
    assigned_to:null,
    reason,
    resolution:null,
    source_event_key:`${taskType}:${sourceId}`,
    created_at:now,
    updated_at:now,
    resolved_at:null,
  };
}

async function openLocalManualTask(record) {
  if (configured.database) return null;
  const db = await readLocalDb();
  db.aiManualTasks ||= [];
  db.aiOperationsEvents ||= [];
  const existing = db.aiManualTasks.find(item => (
    item.source_type === record.source_type
    && item.source_id === record.source_id
    && ACTIVE_MANUAL_TASK_STATUSES.has(item.status)
  ));
  if (existing) return existing;
  db.aiManualTasks.unshift(record);
  db.aiOperationsEvents.unshift({
    id:crypto.randomUUID(),
    task_id:record.id,
    deployment_scope:record.deployment_scope,
    actor_id:null,
    action:"task_open",
    from_status:null,
    to_status:"open",
    reason:record.reason,
    source_event_key:`ai-task-open:${record.id}`,
    metadata:{ taskType:record.task_type,sourceType:record.source_type },
    created_at:record.created_at,
  });
  await writeLocalDb(db);
  return record;
}

export function openLocalGenerationFailureTask(job) {
  return openLocalManualTask(openTaskRecord({
    taskType:"generation_failure",
    sourceType:"generation_job",
    sourceId:job.id,
    generationId:job.id,
    userId:job.user_id,
    title:"生成任务需要人工处理",
    priority:Number(job.attempt_count || 0) >= 3 ? "high" : "medium",
    reason:"生成任务失败，请核对供应商状态、重试次数与成本事件。",
    createdAt:job.completed_at,
  }));
}

export function openLocalSafetyReviewTask(event) {
  if (event?.decision !== "review") return Promise.resolve(null);
  return openLocalManualTask(openTaskRecord({
    taskType:"safety_review",
    sourceType:"safety_event",
    sourceId:event.id,
    safetyEventId:event.id,
    userId:event.user_id,
    title:"AI 安全事件需要人工复核",
    priority:"high",
    reason:"自动规则要求人工核验授权、真人或敏感内容边界。",
    createdAt:event.created_at,
  }));
}
