import crypto from "node:crypto";

import { requirePlatformPermission, requireStoreManager } from "../auth.mjs";
import { configured } from "../config.mjs";
import { readJsonBody, send, sendCsv } from "../http.mjs";
import { readLocalDb, supabaseRequest, supabaseRpc } from "../repositories/data.mjs";
import { resolveRefundProviderState } from "../services/refund-provider.mjs";
import {
  buildSettlementReport,
  materializeLocalSettlementEntries,
} from "../services/settlements.mjs";
import {
  exportSettlementReconciliationCsv,
  parseSettlementStatementCsv,
  settlementStatementFingerprint,
} from "../services/settlement-reconciliation.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const BATCH_SELECT = "*,store_settlement_batch_events(*)";
const RECONCILIATION_SELECT = "*,settlement_reconciliation_items(*,store_settlement_batches(batch_no,store_id,payout_provider,payout_reference,payable_amount,status))";
const ADJUSTMENT_SELECT = "*,settlement_reconciliation_items(*,store_settlement_batches(batch_no,payout_provider,payout_reference,payable_amount,status))";

function requiredUuid(value, message) {
  const normalized = String(value || "").trim();
  if (!UUID_PATTERN.test(normalized)) throw Object.assign(new Error(message), { statusCode:400 });
  return normalized;
}

function batchFingerprint(input) {
  return crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function normalizeBatch(batch) {
  return {
    ...batch,
    store_settlement_batch_events:[...(batch.store_settlement_batch_events || [])]
      .sort((left, right) => String(left.created_at).localeCompare(String(right.created_at))),
  };
}

function normalizeBatchError(error) {
  const message = String(error?.message || "");
  const mappings = [
    ["SETTLEMENT_BATCH_CUTOFF_INVALID", "结算截止时间不能晚于当前时间", 400],
    ["SETTLEMENT_BATCH_NO_PAYABLE_ENTRIES", "当前没有可生成结算批次的正向余额", 409],
    ["SETTLEMENT_BATCH_IDEMPOTENCY_CONFLICT", "同一幂等键不能用于不同结算操作", 409],
    ["SETTLEMENT_BATCH_SELF_APPROVAL_FORBIDDEN", "批次创建人不能审批自己的结算批次", 409],
    ["SETTLEMENT_BATCH_PAYOUT_REFERENCE_REQUIRED", "确认打款时必须填写渠道和打款凭证", 400],
    ["SETTLEMENT_BATCH_NOTE_REQUIRED", "请填写至少 4 个字的失败说明", 400],
    ["SETTLEMENT_BATCH_TRANSITION_CONFLICT", "结算批次状态已变化，当前操作不可执行", 409],
    ["SETTLEMENT_BATCH_NOT_FOUND", "结算批次不存在", 404],
  ];
  const match = mappings.find(([code]) => message.includes(code));
  if (!match) return error;
  return Object.assign(new Error(match[1]), { code:match[0], statusCode:match[2] });
}

function normalizeReconciliationError(error) {
  const message = String(error?.message || "");
  const mappings = [
    ["RECONCILIATION_INPUT_INVALID", "渠道账单内容不正确", 400],
    ["RECONCILIATION_IDEMPOTENCY_CONFLICT", "同一幂等键不能用于不同账单", 409],
    ["SETTLEMENT_ADJUSTMENT_IDEMPOTENCY_CONFLICT", "同一幂等键不能用于不同调账操作", 409],
    ["SETTLEMENT_ADJUSTMENT_ITEM_INVALID", "该差异项不支持调账", 409],
    ["SETTLEMENT_ADJUSTMENT_AMOUNT_INVALID", "调账金额必须等于待修正差额", 400],
    ["SETTLEMENT_ADJUSTMENT_REASON_REQUIRED", "请填写至少 4 个字的调账原因", 400],
    ["SETTLEMENT_ADJUSTMENT_SELF_APPROVAL_FORBIDDEN", "调账申请人不能复核自己的申请", 409],
    ["SETTLEMENT_ADJUSTMENT_NOTE_REQUIRED", "请填写至少 4 个字的复核意见", 400],
    ["SETTLEMENT_ADJUSTMENT_TRANSITION_CONFLICT", "调账状态已变化，当前操作不可执行", 409],
    ["SETTLEMENT_ADJUSTMENT_NOT_FOUND", "调账申请不存在", 404],
  ];
  const match = mappings.find(([code]) => message.includes(code));
  if (!match) return error;
  return Object.assign(new Error(match[1]), { code:match[0], statusCode:match[2] });
}

async function selectBatch(batchId) {
  const rows = await supabaseRequest("store_settlement_batches", {
    query:`?select=${BATCH_SELECT}&id=eq.${encodeURIComponent(batchId)}&limit=1`,
  });
  return rows?.[0] ? normalizeBatch(rows[0]) : null;
}

async function merchantReport(req, res) {
  const { store } = await requireStoreManager(req);
  if (!configured.database) {
    const db = await readLocalDb();
    const batches = (db.settlementBatches || []).filter(batch => batch.store_id === store.id);
    return send(res, 200, buildSettlementReport(materializeLocalSettlementEntries(db, store.id), {
      assignedEntryIds:batches.flatMap(batch => batch.entry_ids || []),
      batches,
      providerState:resolveRefundProviderState(),
    }));
  }

  const [entries, batches] = await Promise.all([
    supabaseRequest("store_settlement_entries", {
      query:`?select=*&store_id=eq.${encodeURIComponent(store.id)}&order=created_at.desc&limit=500`,
    }),
    supabaseRequest("store_settlement_batches", {
      query:`?select=*&store_id=eq.${encodeURIComponent(store.id)}&order=created_at.desc&limit=100`,
    }),
  ]);
  const batchIds = (batches || []).map(batch => batch.id);
  const assignments = batchIds.length
    ? await supabaseRequest("store_settlement_batch_entries", {
        query:`?select=settlement_entry_id&batch_id=in.(${batchIds.join(",")})&limit=2000`,
      })
    : [];
  return send(res, 200, buildSettlementReport(entries || [], {
    assignedEntryIds:(assignments || []).map(item => item.settlement_entry_id),
    batches:batches || [],
    providerState:resolveRefundProviderState(),
  }));
}

async function createBatch(req, res) {
  const { user:actor } = await requirePlatformPermission(req, "platform.finance.manage");
  if (!configured.database) throw Object.assign(new Error("结算批次只允许在事务数据库模式创建"), { statusCode:503 });
  const body = await readJsonBody(req);
  const storeId = requiredUuid(body.storeId, "店铺编号不正确");
  const idempotencyKey = requiredUuid(body.idempotencyKey, "结算幂等键不正确");
  const cutoffDate = new Date(body.cutoffAt || Date.now());
  if (Number.isNaN(cutoffDate.getTime())) throw Object.assign(new Error("结算截止时间不正确"), { statusCode:400 });
  const cutoffAt = cutoffDate.toISOString();
  const currency = String(body.currency || "CNY").trim().toUpperCase();
  if (!/^[A-Z]{3}$/u.test(currency)) throw Object.assign(new Error("结算币种不正确"), { statusCode:400 });
  const fingerprint = batchFingerprint({ storeId, cutoffAt, currency });
  let batchId;
  try {
    batchId = await supabaseRpc("create_store_settlement_batch", {
      p_store_id:storeId,
      p_actor_id:actor.id,
      p_cutoff_at:cutoffAt,
      p_currency:currency,
      p_idempotency_key:idempotencyKey,
      p_request_fingerprint:fingerprint,
    });
  } catch (error) {
    throw normalizeBatchError(error);
  }
  return send(res, 201, await selectBatch(String(batchId)));
}

async function transitionBatch(req, res, batchId) {
  const { user:actor } = await requirePlatformPermission(req, "platform.finance.manage");
  if (!configured.database) throw Object.assign(new Error("结算批次只允许在事务数据库模式处理"), { statusCode:503 });
  const body = await readJsonBody(req);
  const id = requiredUuid(batchId, "结算批次编号不正确");
  const idempotencyKey = requiredUuid(body.idempotencyKey, "结算幂等键不正确");
  const action = String(body.action || "").trim();
  const note = String(body.note || "").trim().slice(0, 1000);
  const payoutProvider = String(body.payoutProvider || "").trim().slice(0, 80);
  const payoutReference = String(body.payoutReference || "").trim().slice(0, 160);
  const fingerprint = batchFingerprint({ id, action, note, payoutProvider, payoutReference });
  try {
    await supabaseRpc("transition_store_settlement_batch", {
      p_batch_id:id,
      p_actor_id:actor.id,
      p_action:action,
      p_note:note,
      p_payout_provider:payoutProvider,
      p_payout_reference:payoutReference,
      p_idempotency_key:idempotencyKey,
      p_request_fingerprint:fingerprint,
    });
  } catch (error) {
    throw normalizeBatchError(error);
  }
  return send(res, 200, await selectBatch(id));
}

async function selectReconciliation(importId) {
  const rows = await supabaseRequest("settlement_reconciliation_imports", {
    query:`?select=${RECONCILIATION_SELECT}&id=eq.${encodeURIComponent(importId)}&limit=1`,
  });
  return rows?.[0] || null;
}

async function selectAdjustment(adjustmentId) {
  const rows = await supabaseRequest("settlement_adjustments", {
    query:`?select=${ADJUSTMENT_SELECT}&id=eq.${encodeURIComponent(adjustmentId)}&limit=1`,
  });
  return rows?.[0] || null;
}

async function importReconciliation(req, res) {
  const { user:actor } = await requirePlatformPermission(req, "platform.finance.manage");
  if (!configured.database) throw Object.assign(new Error("渠道账单只允许在事务数据库模式导入"), { statusCode:503 });
  const body = await readJsonBody(req, 2 * 1024 * 1024);
  const provider = String(body.provider || "").trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{1,39}$/u.test(provider)) throw Object.assign(new Error("请选择正确的打款渠道"), { statusCode:400 });
  const filename = String(body.filename || "statement.csv").trim().slice(0, 240);
  const idempotencyKey = requiredUuid(body.idempotencyKey, "导入幂等键不正确");
  const rows = parseSettlementStatementCsv(body.csv, { maxRows:2000 });
  const fileSha256 = crypto.createHash("sha256").update(String(body.csv || "")).digest("hex");
  const fingerprint = settlementStatementFingerprint({ provider, filename, rows });
  let importId;
  try {
    importId = await supabaseRpc("import_settlement_reconciliation", {
      p_actor_id:actor.id,
      p_provider:provider,
      p_filename:filename,
      p_file_sha256:fileSha256,
      p_rows:rows,
      p_idempotency_key:idempotencyKey,
      p_request_fingerprint:fingerprint,
    });
  } catch (error) {
    throw normalizeReconciliationError(error);
  }
  return send(res, 201, await selectReconciliation(String(importId)));
}

async function requestAdjustment(req, res) {
  const { user:actor } = await requirePlatformPermission(req, "platform.finance.manage");
  if (!configured.database) throw Object.assign(new Error("差异调账只允许在事务数据库模式处理"), { statusCode:503 });
  const body = await readJsonBody(req);
  const itemId = requiredUuid(body.itemId, "差异项编号不正确");
  const idempotencyKey = requiredUuid(body.idempotencyKey, "调账幂等键不正确");
  const amount = Number(body.amount);
  const reason = String(body.reason || "").trim().slice(0, 1000);
  const fingerprint = batchFingerprint({ itemId, amount, reason });
  let adjustmentId;
  try {
    adjustmentId = await supabaseRpc("request_settlement_adjustment", {
      p_item_id:itemId,
      p_actor_id:actor.id,
      p_amount:amount,
      p_reason:reason,
      p_idempotency_key:idempotencyKey,
      p_request_fingerprint:fingerprint,
    });
  } catch (error) {
    throw normalizeReconciliationError(error);
  }
  return send(res, 201, await selectAdjustment(String(adjustmentId)));
}

async function transitionAdjustment(req, res, adjustmentId) {
  const { user:actor } = await requirePlatformPermission(req, "platform.finance.manage");
  if (!configured.database) throw Object.assign(new Error("差异调账只允许在事务数据库模式处理"), { statusCode:503 });
  const body = await readJsonBody(req);
  const id = requiredUuid(adjustmentId, "调账申请编号不正确");
  const idempotencyKey = requiredUuid(body.idempotencyKey, "调账幂等键不正确");
  const action = String(body.action || "").trim();
  const note = String(body.note || "").trim().slice(0, 1000);
  const fingerprint = batchFingerprint({ id, action, note });
  try {
    await supabaseRpc("transition_settlement_adjustment", {
      p_adjustment_id:id,
      p_actor_id:actor.id,
      p_action:action,
      p_note:note,
      p_idempotency_key:idempotencyKey,
      p_request_fingerprint:fingerprint,
    });
  } catch (error) {
    throw normalizeReconciliationError(error);
  }
  return send(res, 200, await selectAdjustment(id));
}

async function exportReconciliations(req, res, url) {
  await requirePlatformPermission(req, "platform.finance.read");
  const importId = String(url.searchParams.get("importId") || "").trim();
  if (importId) requiredUuid(importId, "导入批次编号不正确");
  if (!configured.database) return sendCsv(res, "settlement-reconciliation.csv", exportSettlementReconciliationCsv([]));
  const importQuery = importId ? `&import_id=eq.${encodeURIComponent(importId)}` : "";
  const rows = await supabaseRequest("settlement_reconciliation_items", {
    query:`?select=*,settlement_reconciliation_imports(import_no,provider),store_settlement_batches(batch_no)${importQuery}&order=created_at.desc&limit=5000`,
  });
  const items = (rows || []).map(item => ({
    ...item,
    import_no:item.settlement_reconciliation_imports?.import_no,
    provider:item.settlement_reconciliation_imports?.provider,
    batch_no:item.store_settlement_batches?.batch_no,
  }));
  return sendCsv(res, `settlement-reconciliation-${new Date().toISOString().slice(0, 10)}.csv`, exportSettlementReconciliationCsv(items));
}

export async function handleSettlementRoutes(req, res, url) {
  if (url.pathname === "/api/merchant/settlements" && req.method === "GET") return merchantReport(req, res);

  if (url.pathname === "/api/admin/settlement-batches" && req.method === "GET") {
    await requirePlatformPermission(req, "platform.finance.read");
    if (!configured.database) return send(res, 200, { items:[] });
    const status = String(url.searchParams.get("status") || "all");
    const statusQuery = status === "all" ? "" : `&status=eq.${encodeURIComponent(status)}`;
    const rows = await supabaseRequest("store_settlement_batches", {
      query:`?select=${BATCH_SELECT}${statusQuery}&order=created_at.desc&limit=200`,
    });
    return send(res, 200, { items:(rows || []).map(normalizeBatch) });
  }
  if (url.pathname === "/api/admin/settlement-batches" && req.method === "POST") return createBatch(req, res);
  const actionMatch = url.pathname.match(/^\/api\/admin\/settlement-batches\/([^/]+)\/actions$/u);
  if (actionMatch && req.method === "POST") return transitionBatch(req, res, decodeURIComponent(actionMatch[1]));

  if (url.pathname === "/api/admin/settlement-reconciliations" && req.method === "GET") {
    await requirePlatformPermission(req, "platform.finance.read");
    if (!configured.database) return send(res, 200, { items:[] });
    const rows = await supabaseRequest("settlement_reconciliation_imports", {
      query:`?select=${RECONCILIATION_SELECT}&order=created_at.desc&limit=100`,
    });
    return send(res, 200, { items:rows || [] });
  }
  if (url.pathname === "/api/admin/settlement-reconciliations" && req.method === "POST") return importReconciliation(req, res);
  if (url.pathname === "/api/admin/settlement-reconciliations/export.csv" && req.method === "GET") return exportReconciliations(req, res, url);
  if (url.pathname === "/api/admin/settlement-adjustments" && req.method === "GET") {
    await requirePlatformPermission(req, "platform.finance.read");
    if (!configured.database) return send(res, 200, { items:[] });
    const rows = await supabaseRequest("settlement_adjustments", {
      query:`?select=${ADJUSTMENT_SELECT}&order=created_at.desc&limit=200`,
    });
    return send(res, 200, { items:rows || [] });
  }
  if (url.pathname === "/api/admin/settlement-adjustments" && req.method === "POST") return requestAdjustment(req, res);
  const adjustmentActionMatch = url.pathname.match(/^\/api\/admin\/settlement-adjustments\/([^/]+)\/actions$/u);
  if (adjustmentActionMatch && req.method === "POST") return transitionAdjustment(req, res, decodeURIComponent(adjustmentActionMatch[1]));
  return false;
}
