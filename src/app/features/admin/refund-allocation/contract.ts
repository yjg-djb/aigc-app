export interface AllocationSource {
  readonly refundId: string; readonly afterSaleId: string; readonly orderId: string; readonly fulfillmentId: string; readonly paymentId: string;
  readonly currency: string; readonly provider: string; readonly paymentAmountMinor: number; readonly amountMinor: number; readonly inventoryFingerprint: string;
  readonly items: readonly { readonly orderItemId: string; readonly lineTotalMinor: number }[];
}
export interface AllocationLine { readonly orderItemId: string; readonly amountMinor: number; }
export interface AllocationProposal {
  readonly id: string; readonly refundId: string; readonly source: AllocationSource; readonly sourceFingerprint: string;
  readonly items: readonly AllocationLine[]; readonly reason: string; readonly evidenceRef: string; readonly requestedBy: string;
  readonly status: "pending" | "approved" | "rejected"; readonly reviewedBy: string | null; readonly reviewNote: string | null;
  readonly createdAt: string; readonly reviewedAt: string | null;
}
export interface AllocationSnapshot { readonly source: AllocationSource; readonly sourceFingerprint: string; readonly proposals: readonly AllocationProposal[]; }
export type AllocationQuery = { readonly kind: "refund" | "proposal"; readonly id: string };
export type AllocationCommand =
  | { readonly kind: "propose"; readonly snapshot: AllocationSnapshot; readonly items: readonly AllocationLine[]; readonly reason: string; readonly evidenceRef: string; readonly key: string }
  | { readonly kind: "review"; readonly proposal: AllocationProposal; readonly decision: "approve" | "reject"; readonly note: string; readonly key: string };
export interface FinanceAccess { readonly userId: string; readonly canManage: boolean; }
export const allocationUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const invalid = () => new Error("金额分配数据校验失败，请重新查询。");
export function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid(); return value as Record<string, unknown>; }
function uuid(value: unknown): string { if (typeof value !== "string" || !allocationUuid.test(value)) throw invalid(); return value; }
function minor(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid(); return value; }
function fingerprint(value: unknown): string { if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) throw invalid(); return value; }
function text(value: unknown, min: number, max: number): string { if (typeof value !== "string" || value.trim().length < min || value.length > max) throw invalid(); return value; }
function date(value: unknown): string { const result = text(value, 20, 40); if (!/^\d{4}-\d{2}-\d{2}T/u.test(result) || !Number.isFinite(Date.parse(result))) throw invalid(); return result; }
function source(value: unknown): AllocationSource {
  const r = object(value);
  if (!Array.isArray(r.items) || r.items.length < 2 || r.items.length > 100 || typeof r.currency !== "string" || !/^[A-Z]{3}$/u.test(r.currency)) throw invalid();
  const items = r.items.map(value => { const row = object(value); return { orderItemId: uuid(row.orderItemId), lineTotalMinor: minor(row.lineTotalMinor) }; }).sort((a, b) => a.orderItemId.localeCompare(b.orderItemId));
  const amountMinor = minor(r.amountMinor), paymentAmountMinor = minor(r.paymentAmountMinor), total = items.reduce((sum, item) => sum + item.lineTotalMinor, 0);
  if (new Set(items.map(item => item.orderItemId)).size !== items.length || !Number.isSafeInteger(total) || amountMinor <= 0 || amountMinor > paymentAmountMinor || amountMinor > total) throw invalid();
  return { refundId: uuid(r.refundId), afterSaleId: uuid(r.afterSaleId), orderId: uuid(r.orderId), fulfillmentId: uuid(r.fulfillmentId), paymentId: uuid(r.paymentId), currency: r.currency,
    provider: text(r.provider, 1, 50), inventoryFingerprint: fingerprint(r.inventoryFingerprint), amountMinor, paymentAmountMinor, items };
}
export function assertAllocationLines(s: AllocationSource, items: readonly AllocationLine[]) {
  const total = items.reduce((sum, item) => sum + item.amountMinor, 0), lines = new Map(items.map(item => [item.orderItemId, item.amountMinor]));
  if (items.length !== s.items.length || lines.size !== items.length || !Number.isSafeInteger(total) || total !== s.amountMinor ||
    items.some(item => !Number.isSafeInteger(item.amountMinor) || item.amountMinor < 0) || s.items.some(item => !lines.has(item.orderItemId) || lines.get(item.orderItemId)! > item.lineTotalMinor)) throw new Error("请填写全部商品金额（未分配填 0），合计须等于退款总额且单项不能超过原商品金额。");
}
export function decodeAllocationProposal(value: unknown): AllocationProposal {
  const r = object(value), original = source(r.source);
  if (!Array.isArray(r.items) || r.items.length > 100 || !["pending", "approved", "rejected"].includes(String(r.status))) throw invalid();
  const items = r.items.map(value => { const line = object(value); return { orderItemId: uuid(line.orderItemId), amountMinor: minor(line.amountMinor) }; }).sort((a, b) => a.orderItemId.localeCompare(b.orderItemId));
  assertAllocationLines(original, items);
  const requestedBy = uuid(r.requestedBy), reviewedBy = r.reviewedBy === null ? null : uuid(r.reviewedBy), reviewNote = r.reviewNote === null ? null : text(r.reviewNote, 8, 1000), reviewedAt = r.reviewedAt === null ? null : date(r.reviewedAt);
  if (uuid(r.refundId) !== original.refundId || (r.status === "pending" ? reviewedBy !== null || reviewNote !== null || reviewedAt !== null : !reviewedBy || !reviewNote || !reviewedAt || reviewedBy === requestedBy)) throw invalid();
  return { id: uuid(r.id), refundId: original.refundId, source: original, sourceFingerprint: fingerprint(r.sourceFingerprint), items, reason: text(r.reason, 8, 1000), evidenceRef: text(r.evidenceRef, 8, 200),
    requestedBy, reviewedBy, reviewNote, status: r.status as AllocationProposal["status"], createdAt: date(r.createdAt), reviewedAt };
}
export function decodeAllocationSnapshot(value: unknown, refundId: string): AllocationSnapshot {
  const r = object(value), original = source(r.source);
  if (original.refundId !== refundId || !Array.isArray(r.proposals) || r.proposals.length > 20) throw invalid();
  const proposals = r.proposals.map(decodeAllocationProposal);
  if (new Set(proposals.map(item => item.id)).size !== proposals.length || proposals.some(item => item.refundId !== refundId) || proposals.filter(item => item.status !== "rejected").length > 1) throw invalid();
  return { source: original, sourceFingerprint: fingerprint(r.sourceFingerprint), proposals };
}
export function decodeFinanceAccess(value: unknown, actorId: string): FinanceAccess {
  const r = object(value);
  if (uuid(r.userId) !== actorId || r.source !== "postgres" || r.aal !== "aal2" || !Array.isArray(r.permissions) || !r.permissions.every(p => typeof p === "string")) throw invalid();
  if (!r.permissions.includes("*") && !r.permissions.includes("platform.finance.read")) throw new Error("当前账号没有财务读取权限，请联系平台管理员。");
  return { userId: actorId, canManage: r.permissions.includes("*") || r.permissions.includes("platform.finance.manage") };
}
/** The backend's contract uses two decimal places; use integer arithmetic, never float rounding. */
export function parseAllocationAmount(value: string): number | null {
  if (!/^(0|[1-9]\d{0,13})(\.\d{1,2})?$/u.test(value)) return null;
  const [whole, fraction = ""] = value.split("."), result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(result) ? result : null;
}
export function allocationAmount(value: number, currency: string): string { return `${currency} ${Math.trunc(value / 100)}.${String(value % 100).padStart(2, "0")}`; }
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]));
  return value;
}
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
export function assertCommandResult(command: AllocationCommand, row: AllocationProposal, actorId: string) {
  if (command.kind === "propose") {
    if (row.refundId !== command.snapshot.source.refundId || row.requestedBy !== actorId || row.sourceFingerprint !== command.snapshot.sourceFingerprint ||
      !same(row.source, command.snapshot.source) || !same(row.items, [...command.items].sort((a, b) => a.orderItemId.localeCompare(b.orderItemId))) || row.reason !== command.reason || row.evidenceRef !== command.evidenceRef) throw invalid();
  } else if (row.id !== command.proposal.id || row.refundId !== command.proposal.refundId || row.sourceFingerprint !== command.proposal.sourceFingerprint ||
    row.requestedBy !== command.proposal.requestedBy || row.createdAt !== command.proposal.createdAt || !same(row.source, command.proposal.source) || !same(row.items, command.proposal.items) ||
    row.reason !== command.proposal.reason || row.evidenceRef !== command.proposal.evidenceRef || row.reviewedBy !== actorId || row.reviewNote !== command.note || row.status !== (command.decision === "approve" ? "approved" : "rejected")) throw invalid();
}
