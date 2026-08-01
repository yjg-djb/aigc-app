import crypto from "node:crypto";

const HEADER_ALIASES = new Map([
  ["provider_reference", "provider_reference"], ["payout_reference", "provider_reference"],
  ["transaction_id", "provider_reference"], ["reference", "provider_reference"],
  ["渠道流水号", "provider_reference"], ["交易号", "provider_reference"],
  ["provider_amount", "provider_amount"], ["paid_amount", "provider_amount"],
  ["amount", "provider_amount"], ["金额", "provider_amount"],
  ["currency", "currency"], ["币种", "currency"],
  ["provider_status", "provider_status"], ["status", "provider_status"], ["状态", "provider_status"],
  ["provider_paid_at", "provider_paid_at"], ["paid_at", "provider_paid_at"],
  ["paid_time", "provider_paid_at"], ["打款时间", "provider_paid_at"],
  ["batch_no", "batch_no"], ["settlement_batch_no", "batch_no"], ["结算批次号", "batch_no"],
]);

function publicError(message, code) {
  return Object.assign(new Error(message), { statusCode:400, code });
}

function normalizeHeader(value) {
  const normalized = String(value || "").replace(/^\uFEFF/u, "").trim().toLowerCase().replace(/[\s-]+/gu, "_");
  return HEADER_ALIASES.get(normalized) || normalized;
}

function normalizeStatus(value) {
  const normalized = String(value || "paid").trim().toLowerCase();
  if (["paid", "success", "succeeded", "completed", "成功", "已支付", "已打款"].includes(normalized)) return "paid";
  if (["failed", "failure", "失败", "已失败"].includes(normalized)) return "failed";
  if (["processing", "pending", "处理中", "待处理"].includes(normalized)) return "processing";
  throw publicError(`不支持的渠道状态：${value}`, "RECONCILIATION_STATUS_INVALID");
}

function parseCsvMatrix(input) {
  const csv = String(input || "").replace(/^\uFEFF/u, "");
  if (!csv.trim()) throw publicError("请选择包含账单明细的 CSV 文件", "RECONCILIATION_CSV_EMPTY");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    if (quoted) {
      if (char === '"' && csv[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n") { row.push(field.replace(/\r$/u, "")); rows.push(row); row = []; field = ""; }
    else field += char;
  }
  if (quoted) throw publicError("CSV 中存在未闭合的引号", "RECONCILIATION_CSV_INVALID");
  row.push(field.replace(/\r$/u, ""));
  if (row.some(value => String(value).trim())) rows.push(row);
  return rows.filter(values => values.some(value => String(value).trim()));
}

export function parseSettlementStatementCsv(input, { maxRows = 2000 } = {}) {
  const matrix = parseCsvMatrix(input);
  if (matrix.length < 2) throw publicError("CSV 至少需要表头和一条账单明细", "RECONCILIATION_CSV_EMPTY");
  if (matrix.length - 1 > maxRows) throw publicError(`单次最多导入 ${maxRows} 条账单明细`, "RECONCILIATION_ROW_LIMIT");
  const headers = matrix[0].map(normalizeHeader);
  for (const required of ["provider_reference", "provider_amount"]) {
    if (!headers.includes(required)) throw publicError(`CSV 缺少必填列：${required}`, "RECONCILIATION_HEADER_MISSING");
  }
  if (new Set(headers).size !== headers.length) throw publicError("CSV 存在重复列名", "RECONCILIATION_HEADER_DUPLICATE");

  const references = new Set();
  return matrix.slice(1).map((values, index) => {
    const source = Object.fromEntries(headers.map((header, column) => [header, String(values[column] || "").trim()]));
    const providerReference = source.provider_reference.slice(0, 160);
    if (providerReference.length < 4) throw publicError(`第 ${index + 2} 行渠道流水号不正确`, "RECONCILIATION_REFERENCE_INVALID");
    if (references.has(providerReference)) throw publicError(`渠道流水号重复：${providerReference}`, "RECONCILIATION_REFERENCE_DUPLICATE");
    references.add(providerReference);
    const amount = Number(source.provider_amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 999_999_999.99 || Math.abs(Math.round(amount * 100) - amount * 100) > 1e-8) {
      throw publicError(`第 ${index + 2} 行金额不正确`, "RECONCILIATION_AMOUNT_INVALID");
    }
    const currency = String(source.currency || "CNY").toUpperCase();
    if (!/^[A-Z]{3}$/u.test(currency)) throw publicError(`第 ${index + 2} 行币种不正确`, "RECONCILIATION_CURRENCY_INVALID");
    const paidAt = source.provider_paid_at ? new Date(source.provider_paid_at) : null;
    if (paidAt && Number.isNaN(paidAt.getTime())) throw publicError(`第 ${index + 2} 行打款时间不正确`, "RECONCILIATION_DATE_INVALID");
    return {
      source_row:index + 2,
      provider_reference:providerReference,
      provider_amount:amount,
      currency,
      provider_status:normalizeStatus(source.provider_status),
      provider_paid_at:paidAt?.toISOString() || null,
      batch_no:String(source.batch_no || "").slice(0, 80) || null,
      raw_payload:source,
    };
  });
}

export function settlementStatementFingerprint({ provider, filename, rows }) {
  return crypto.createHash("sha256").update(JSON.stringify({ provider, filename, rows })).digest("hex");
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\r\n]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text;
}

export function exportSettlementReconciliationCsv(items) {
  const headers = ["导入批次", "渠道", "渠道流水号", "平台结算批次", "渠道金额", "平台金额", "差异金额", "币种", "渠道状态", "平台状态", "差异类型", "导入时间"];
  const differenceLabels = { matched:"一致", missing_internal:"平台缺失", missing_provider:"渠道缺失", amount_mismatch:"金额差异", currency_mismatch:"币种差异", status_mismatch:"状态差异" };
  const rows = (items || []).map(item => [
    item.import_no, item.provider, item.provider_reference, item.batch_no,
    item.provider_amount, item.internal_amount, item.difference_amount, item.currency,
    item.provider_status, item.internal_status, differenceLabels[item.difference_type] || item.difference_type, item.created_at,
  ]);
  return `\uFEFF${[headers, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
