import { createHash } from "node:crypto";
import { deduplicateManufacturingProcesses } from "./manufacturing-constraints.ts";

export interface CategoryManufacturingRequirements {
  readonly allowed_processes: readonly string[];
  readonly allowed_materials: readonly string[];
  readonly required_limitations: readonly string[];
  readonly required_quality_checks: readonly string[];
}

export const EMPTY_CATEGORY_MANUFACTURING_REQUIREMENTS: CategoryManufacturingRequirements = Object.freeze({
  allowed_processes: Object.freeze([]),
  allowed_materials: Object.freeze([]),
  required_limitations: Object.freeze([]),
  required_quality_checks: Object.freeze([]),
});

/** Platform-managed product categories. Products reference a category by id and by name; the APP lists a product
 * only while its category is active, allows products and still carries that name. */
export interface ManagedCategory {
  readonly id: string; readonly name: string; readonly slug: string; readonly allows_products: boolean; readonly status: "active" | "disabled";
  readonly sort_order: number; readonly manufacturing_requirements: CategoryManufacturingRequirements;
  readonly product_count: number; readonly live_product_count: number; readonly updated_at: string;
}
export interface CategoryCreateInput {
  readonly id: string; readonly name: string; readonly slug: string; readonly allowsProducts: boolean; readonly sortOrder: number;
  readonly manufacturingRequirements: CategoryManufacturingRequirements;
  readonly reason: string; readonly idempotencyKey: string;
}
export interface CategoryUpdateInput {
  readonly name: string | null; readonly allowsProducts: boolean | null; readonly status: "active" | "disabled" | null; readonly sortOrder: number | null;
  readonly manufacturingRequirements: CategoryManufacturingRequirements | null;
  readonly expectedUpdatedAt: string; readonly confirmHidesLiveProducts: boolean; readonly reason: string; readonly idempotencyKey: string;
}
export interface CategoryGovernanceRepository {
  listCategories(): Promise<readonly ManagedCategory[]>;
  createCategory(actorId: string, input: CategoryCreateInput, fingerprint: string): Promise<ManagedCategory>;
  updateCategory(actorId: string, id: string, input: CategoryUpdateInput, fingerprint: string): Promise<ManagedCategory>;
}

export function categoryError(message: string, statusCode = 400, code = "CATEGORY_GOVERNANCE_INVALID", details?: Readonly<Record<string, unknown>>): Error {
  return Object.assign(new Error(message), { statusCode, code, expose: true, ...(details ? { details } : {}) });
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const SLUG = /^[a-z0-9][a-z0-9-]{0,118}[a-z0-9]$|^[a-z0-9]$/u;
const MAX_REQUIREMENT_ITEMS = 30;
const MAX_REQUIREMENT_ITEM_LEN = 80;
const MAX_REQUIREMENT_BYTES = 16_384;
function record(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
export function requireCategoryUuid(value: unknown, label: string): string { const text = String(value ?? "").trim().toLowerCase(); if (!UUID.test(text)) throw categoryError(`${label}无效`); return text; }
function name(value: unknown): string { const text = String(value ?? "").trim().replace(/\s+/gu, " "); if (text.length < 1 || text.length > 40) throw categoryError("分类名称需为 1 至 40 个字"); return text; }
function reason(value: unknown): string { const text = String(value ?? "").trim(); if (text.length < 4 || text.length > 500) throw categoryError("请填写 4 至 500 字的操作说明，会写入审计记录", 400, "CATEGORY_REASON_REQUIRED"); return text; }
function sortOrder(value: unknown): number { const number = Number(value ?? 0); if (!Number.isInteger(number) || number < -1_000_000 || number > 1_000_000) throw categoryError("排序值需为整数"); return number; }
function key(body: Record<string, unknown>, header: unknown): string {
  const bodyKey = requireCategoryUuid(body.idempotency_key, "幂等键"), headerKey = requireCategoryUuid(Array.isArray(header) ? header[0] : header, "幂等键");
  if (bodyKey !== headerKey) throw categoryError("请求头与请求体的幂等键不一致", 400, "CATEGORY_IDEMPOTENCY_KEY_MISMATCH"); return bodyKey;
}

function normalizeRequirementList(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw categoryError(`${label}格式无效`);
  const seen = new Set<string>();
  const items: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") throw categoryError(`${label}每项必须是有效文本`);
    const item = raw.trim();
    if (!item) continue;
    if (item.length > MAX_REQUIREMENT_ITEM_LEN) throw categoryError(`${label}每项不能超过 ${MAX_REQUIREMENT_ITEM_LEN} 个字`);
    if (seen.has(item)) continue;
    seen.add(item);
    items.push(item);
    if (items.length > MAX_REQUIREMENT_ITEMS) throw categoryError(`${label}最多填写 ${MAX_REQUIREMENT_ITEMS} 项`);
  }
  return items;
}

export function normalizeCategoryManufacturingRequirements(value: unknown): CategoryManufacturingRequirements {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw categoryError("品类制造配置格式无效");
  }
  const source = value as Record<string, unknown>;
  const rawProcesses = normalizeRequirementList(source.allowed_processes, "默认工艺");
  const result: CategoryManufacturingRequirements = Object.freeze({
    allowed_processes: Object.freeze(deduplicateManufacturingProcesses(rawProcesses)),
    allowed_materials: Object.freeze(normalizeRequirementList(source.allowed_materials, "默认材料")),
    required_limitations: Object.freeze(normalizeRequirementList(source.required_limitations, "默认限制")),
    required_quality_checks: Object.freeze(normalizeRequirementList(source.required_quality_checks, "默认质检要求")),
  });
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > MAX_REQUIREMENT_BYTES) {
    throw categoryError("品类制造配置内容过长");
  }
  return result;
}

export function projectCategoryManufacturingRequirements(value: unknown): CategoryManufacturingRequirements {
  const source = record(value);
  const safeStrings = (raw: unknown): string[] =>
    Array.isArray(raw)
      ? [...new Set(raw.map(item => (typeof item === "string" ? item.trim() : "")).filter(item => item && item.length <= MAX_REQUIREMENT_ITEM_LEN))].slice(0, MAX_REQUIREMENT_ITEMS)
      : [];
  return {
    allowed_processes: deduplicateManufacturingProcesses(safeStrings(source.allowed_processes)),
    allowed_materials: safeStrings(source.allowed_materials),
    required_limitations: safeStrings(source.required_limitations),
    required_quality_checks: safeStrings(source.required_quality_checks),
  };
}

export function normalizeCategoryCreate(value: unknown, header: unknown): CategoryCreateInput {
  const body = record(value), idempotencyKey = key(body, header), slugValue = String(body.slug ?? "").trim().toLowerCase();
  const slug = slugValue || `category-${idempotencyKey.slice(0, 8)}`;
  if (!SLUG.test(slug)) throw categoryError("分类标识只能包含小写字母、数字和短横线");
  const manufacturingRequirements = body.manufacturing_requirements == null
    ? EMPTY_CATEGORY_MANUFACTURING_REQUIREMENTS
    : normalizeCategoryManufacturingRequirements(body.manufacturing_requirements);
  return { id: requireCategoryUuid(body.id ?? idempotencyKey, "分类编号"), name: name(body.name), slug, allowsProducts: body.allows_products !== false, sortOrder: sortOrder(body.sort_order), manufacturingRequirements, reason: reason(body.reason), idempotencyKey };
}

export function normalizeCategoryUpdate(value: unknown, header: unknown): CategoryUpdateInput {
  const body = record(value), status = body.status == null ? null : String(body.status);
  if (status !== null && status !== "active" && status !== "disabled") throw categoryError("分类状态无效");
  const expected = new Date(String(body.expected_updated_at ?? ""));
  if (!Number.isFinite(expected.getTime())) throw categoryError("缺少分类版本，请刷新后重试", 409, "CATEGORY_STATE_CONFLICT");
  const manufacturingRequirements = body.manufacturing_requirements == null
    ? null
    : normalizeCategoryManufacturingRequirements(body.manufacturing_requirements);
  const input: CategoryUpdateInput = { name: body.name == null ? null : name(body.name), allowsProducts: body.allows_products == null ? null : body.allows_products === true,
    status: status as CategoryUpdateInput["status"], sortOrder: body.sort_order == null ? null : sortOrder(body.sort_order), manufacturingRequirements,
    expectedUpdatedAt: expected.toISOString(),
    confirmHidesLiveProducts: body.confirm_hides_live_products === true, reason: reason(body.reason), idempotencyKey: key(body, header) };
  if (input.name === null && input.allowsProducts === null && input.status === null && input.sortOrder === null && input.manufacturingRequirements === null) throw categoryError("没有需要修改的内容");
  return input;
}

export function categoryFingerprint(value: unknown): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
