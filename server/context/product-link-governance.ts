import type { IdentityPrincipal } from "./account.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export const STORE_LINK_POLICIES = ["buyers_and_authorized", "authorized_only", "open"] as const;
export type StoreLinkPolicy = (typeof STORE_LINK_POLICIES)[number];

export const PRODUCT_LINK_OVERRIDES = ["inherit", "buyers_and_authorized", "authorized_only", "open", "disabled"] as const;
export type ProductLinkOverride = (typeof PRODUCT_LINK_OVERRIDES)[number];

export type EffectiveProductLinkPolicy = "buyers_and_authorized" | "authorized_only" | "open" | "disabled";

export const PRODUCT_LINK_AUTH_SCOPES = ["store", "product"] as const;
export type ProductLinkAuthScope = (typeof PRODUCT_LINK_AUTH_SCOPES)[number];

export const PRODUCT_LINK_AUTH_STATUSES = ["pending", "approved", "rejected", "revoked"] as const;
export type ProductLinkAuthStatus = (typeof PRODUCT_LINK_AUTH_STATUSES)[number];

export const PRODUCT_LINK_DECISIONS = ["approve", "reject", "revoke"] as const;
export type ProductLinkDecision = (typeof PRODUCT_LINK_DECISIONS)[number];

export type ProductLinkabilityReason =
  | "store_owner_or_staff"
  | "authorized"
  | "verified_buyer"
  | "open_policy"
  | "requires_authorization"
  | "product_disabled"
  | "product_unavailable";

export const DEFAULT_STORE_LINK_POLICY: StoreLinkPolicy = "buyers_and_authorized";

export function productLinkError(
  message: string,
  statusCode: number,
  code: string,
  details?: Readonly<Record<string, unknown>>,
): Error & { statusCode: number; code: string; expose: true; details?: Readonly<Record<string, unknown>> } {
  return Object.assign(new Error(message), {
    statusCode,
    code,
    expose: true as const,
    ...(details ? { details } : {}),
  });
}

export function resolveEffectiveProductLinkPolicy(
  storeDefault: StoreLinkPolicy,
  override: ProductLinkOverride,
): EffectiveProductLinkPolicy {
  return override === "inherit" ? storeDefault : override;
}

export function evaluateLinkEligibility(input: {
  readonly productAvailable: boolean;
  readonly storeDefaultPolicy: StoreLinkPolicy;
  readonly productOverride: ProductLinkOverride;
  readonly isStoreMember: boolean;
  readonly hasApprovedAuthorization: boolean;
  readonly isVerifiedBuyer: boolean;
}): {
  readonly canLink: boolean;
  readonly reason: ProductLinkabilityReason;
  readonly effectivePolicy: EffectiveProductLinkPolicy;
  readonly canRequestAuthorization: boolean;
} {
  const effectivePolicy = resolveEffectiveProductLinkPolicy(input.storeDefaultPolicy, input.productOverride);
  if (!input.productAvailable) {
    return { canLink: false, reason: "product_unavailable", effectivePolicy, canRequestAuthorization: false };
  }
  if (input.isStoreMember) {
    return { canLink: true, reason: "store_owner_or_staff", effectivePolicy, canRequestAuthorization: false };
  }
  if (effectivePolicy === "disabled") {
    return { canLink: false, reason: "product_disabled", effectivePolicy, canRequestAuthorization: false };
  }
  if (input.hasApprovedAuthorization) {
    return { canLink: true, reason: "authorized", effectivePolicy, canRequestAuthorization: false };
  }
  if (effectivePolicy === "open") {
    return { canLink: true, reason: "open_policy", effectivePolicy, canRequestAuthorization: false };
  }
  if (effectivePolicy === "buyers_and_authorized" && input.isVerifiedBuyer) {
    return { canLink: true, reason: "verified_buyer", effectivePolicy, canRequestAuthorization: false };
  }
  return {
    canLink: false,
    reason: "requires_authorization",
    effectivePolicy,
    canRequestAuthorization: true,
  };
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

export function parseProductIdsList(input: unknown, maxCount = 50): string[] {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(",").map((part) => part.trim()).filter(Boolean)
      : [];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isUuid(item)) {
      throw productLinkError("商品编号格式无效", 400, "PRODUCT_LINK_PRODUCT_ID_INVALID");
    }
    const normalized = item.trim().toLowerCase();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      unique.push(normalized);
    }
    if (unique.length > maxCount) {
      throw productLinkError(`单次最多查询 ${maxCount} 件商品的关联权限`, 400, "PRODUCT_LINK_BATCH_TOO_LARGE");
    }
  }
  return unique;
}

export function parseStoreLinkPolicy(body: unknown): { readonly defaultPolicy: StoreLinkPolicy } {
  const obj = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const raw = String(obj.default_policy ?? obj.defaultPolicy ?? "").trim();
  if (!(STORE_LINK_POLICIES as readonly string[]).includes(raw)) {
    throw productLinkError("店铺默认关联策略无效", 400, "PRODUCT_LINK_POLICY_INVALID");
  }
  return { defaultPolicy: raw as StoreLinkPolicy };
}

export function parseProductLinkOverride(body: unknown): { readonly policy: ProductLinkOverride } {
  const obj = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const raw = String(obj.policy ?? "").trim();
  if (!(PRODUCT_LINK_OVERRIDES as readonly string[]).includes(raw)) {
    throw productLinkError("单品关联规则无效", 400, "PRODUCT_LINK_OVERRIDE_INVALID");
  }
  return { policy: raw as ProductLinkOverride };
}

export interface ConsumerLinkRequestInput {
  readonly storeId: string;
  readonly productId: string | null;
  readonly scope: ProductLinkAuthScope;
  readonly note: string;
}

export function parseConsumerLinkRequestInput(body: unknown): ConsumerLinkRequestInput {
  const obj = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const storeId = String(obj.store_id ?? obj.storeId ?? "").trim().toLowerCase();
  const rawProductId = obj.product_id ?? obj.productId;
  const productId = rawProductId == null || String(rawProductId).trim() === "" ? null : String(rawProductId).trim().toLowerCase();
  const rawScope = String(obj.scope ?? (productId ? "product" : "store")).trim();
  const note = String(obj.note ?? "").trim();
  if (!isUuid(storeId)) {
    throw productLinkError("店铺编号格式无效", 400, "PRODUCT_LINK_STORE_ID_INVALID");
  }
  if (!(PRODUCT_LINK_AUTH_SCOPES as readonly string[]).includes(rawScope)) {
    throw productLinkError("授权范围无效（仅支持单品或全店）", 400, "PRODUCT_LINK_SCOPE_INVALID");
  }
  if (rawScope === "product" && !productId) {
    throw productLinkError("申请单品关联授权必须指定商品编号", 400, "PRODUCT_LINK_PRODUCT_REQUIRED");
  }
  if (productId && !isUuid(productId)) {
    throw productLinkError("商品编号格式无效", 400, "PRODUCT_LINK_PRODUCT_ID_INVALID");
  }
  if (note.length > 300) {
    throw productLinkError("申请说明不能超过 300 字", 400, "PRODUCT_LINK_NOTE_TOO_LONG");
  }
  return {
    storeId,
    productId: rawScope === "store" ? null : productId,
    scope: rawScope as ProductLinkAuthScope,
    note,
  };
}

export interface StoreLinkReviewInput {
  readonly decision: ProductLinkDecision;
  readonly reason: string;
  readonly expiresDays: number | null;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
}

export function parseStoreLinkReviewInput(body: unknown, headerKey?: string | null): StoreLinkReviewInput {
  const obj = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const decision = String(obj.decision ?? "").trim();
  if (!(PRODUCT_LINK_DECISIONS as readonly string[]).includes(decision)) {
    throw productLinkError("审核决定无效（仅支持 approve / reject / revoke）", 400, "PRODUCT_LINK_DECISION_INVALID");
  }
  const reason = String(obj.reason ?? "").trim();
  if ((decision === "reject" || decision === "revoke") && reason.length < 2) {
    throw productLinkError("驳回或撤销授权时请填写至少 2 个字的说明", 400, "PRODUCT_LINK_REASON_REQUIRED");
  }
  if (reason.length > 300) {
    throw productLinkError("说明不能超过 300 字", 400, "PRODUCT_LINK_REASON_TOO_LONG");
  }
  let expiresDays: number | null = null;
  const rawExpires = obj.expires_days ?? obj.expiresDays;
  if (rawExpires !== undefined && rawExpires !== null && rawExpires !== "") {
    const parsed = Number(rawExpires);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1095) {
      throw productLinkError("授权有效期天数须在 1 到 1095 之间（留空表示长期有效）", 400, "PRODUCT_LINK_EXPIRES_INVALID");
    }
    expiresDays = parsed;
  }
  const expectedVersion = Number(obj.expected_version ?? obj.expectedVersion ?? 0);
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw productLinkError("缺少有效的并发版本号 expected_version", 400, "PRODUCT_LINK_VERSION_REQUIRED");
  }
  const idempotencyKey = String(headerKey ?? obj.idempotency_key ?? obj.idempotencyKey ?? "").trim();
  if (!isUuid(idempotencyKey)) {
    throw productLinkError("缺少有效的幂等键 Idempotency-Key", 400, "PRODUCT_LINK_IDEMPOTENCY_REQUIRED");
  }
  return {
    decision: decision as ProductLinkDecision,
    reason,
    expiresDays: decision === "approve" ? expiresDays : null,
    expectedVersion,
    idempotencyKey,
  };
}

export interface StoreUnlinkInput {
  readonly reason: string;
  readonly idempotencyKey: string;
}

export function parseStoreUnlinkInput(body: unknown, headerKey?: string | null): StoreUnlinkInput {
  const obj = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const reason = String(obj.reason ?? "").trim();
  if (reason.length < 2 || reason.length > 300) {
    throw productLinkError("解除商品关联请填写 2-300 字的原因说明", 400, "PRODUCT_LINK_UNLINK_REASON_INVALID");
  }
  const idempotencyKey = String(headerKey ?? obj.idempotency_key ?? obj.idempotencyKey ?? "").trim();
  if (!isUuid(idempotencyKey)) {
    throw productLinkError("缺少有效的幂等键 Idempotency-Key", 400, "PRODUCT_LINK_IDEMPOTENCY_REQUIRED");
  }
  return { reason, idempotencyKey };
}

export interface ProductLinkabilityItem {
  readonly product_id: string;
  readonly store_id: string | null;
  readonly store_name: string | null;
  readonly product_name: string | null;
  readonly effective_policy: EffectiveProductLinkPolicy;
  readonly can_link: boolean;
  readonly reason: ProductLinkabilityReason;
  readonly can_request_authorization: boolean;
  readonly auth_status: ProductLinkAuthStatus | null;
  readonly is_verified_buyer: boolean;
  readonly is_store_member: boolean;
}

export interface ConsumerProductLinkRequestItem {
  readonly id: string;
  readonly store_id: string;
  readonly store_name: string;
  readonly product_id: string | null;
  readonly product_name: string | null;
  readonly scope: ProductLinkAuthScope;
  readonly status: ProductLinkAuthStatus;
  readonly note: string;
  readonly expires_at: string | null;
  readonly reviewed_at: string | null;
  readonly review_reason: string | null;
  readonly version: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface StoreProductLinkProductRow {
  readonly product_id: string;
  readonly name: string;
  readonly cover_url: string | null;
  readonly status: string;
  readonly override_policy: ProductLinkOverride;
  readonly effective_policy: EffectiveProductLinkPolicy;
  readonly linked_creation_count: number;
}

export interface StoreProductLinkSettings {
  readonly store_id: string;
  readonly default_policy: StoreLinkPolicy;
  readonly version: number;
  readonly updated_at: string | null;
  readonly pending_request_count: number;
  readonly active_authorization_count: number;
  readonly linked_creation_count: number;
  readonly products: readonly StoreProductLinkProductRow[];
}

export interface StoreProductLinkAuthItem {
  readonly id: string;
  readonly store_id: string;
  readonly product_id: string | null;
  readonly product_name: string | null;
  readonly scope: ProductLinkAuthScope;
  readonly creator_user_id: string;
  readonly creator_display_name: string;
  readonly creator_avatar_url: string | null;
  readonly creator_title: string | null;
  readonly creator_specialties: readonly string[];
  readonly creator_real_name_verified: boolean;
  readonly creator_certified: boolean;
  readonly creator_published_works: number;
  readonly status: ProductLinkAuthStatus;
  readonly note: string;
  readonly expires_at: string | null;
  readonly reviewed_at: string | null;
  readonly review_reason: string | null;
  readonly version: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface StoreLinkedCreationItem {
  readonly creation_id: string;
  readonly title: string;
  readonly cover_url: string | null;
  readonly author_id: string;
  readonly author_name: string;
  readonly published_at: string | null;
  readonly store_products: readonly { readonly id: string; readonly name: string }[];
  readonly link_source: "store_member" | "authorized" | "verified_buyer" | "open_or_legacy";
}

export interface ProductLinkCursorPayload {
  readonly at: string | null;
  readonly id: string;
}

export interface StoreLinkAuthorizationsPageQuery {
  readonly status: "pending" | "approved" | "rejected" | "revoked" | "all";
  readonly q: string;
  readonly limit: number;
  readonly cursor: { readonly at: string; readonly id: string } | null;
}

export interface StoreLinkedCreationsPageQuery {
  readonly q: string;
  readonly limit: number;
  readonly cursor: ProductLinkCursorPayload | null;
}

export interface StoreLinkAuthorizationsPageResult {
  readonly items: readonly StoreProductLinkAuthItem[];
  readonly next_cursor: string | null;
  readonly has_more: boolean;
}

export interface StoreLinkedCreationsPageResult {
  readonly items: readonly StoreLinkedCreationItem[];
  readonly next_cursor: string | null;
  readonly has_more: boolean;
}

export function encodeProductLinkCursor(payload: ProductLinkCursorPayload): string {
  return Buffer.from(JSON.stringify({ at: payload.at, id: payload.id }), "utf8").toString("base64url");
}

export function decodeProductLinkCursor(
  raw: string | null | undefined,
  options?: { readonly allowNullAt?: boolean },
): ProductLinkCursorPayload | null {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(Buffer.from(trimmed, "base64url").toString("utf8")) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("invalid");
    }
    const id = String(parsed.id ?? "").trim().toLowerCase();
    if (!isUuid(id)) throw new Error("invalid id");
    const rawAt = parsed.at;
    if (rawAt === null || rawAt === undefined) {
      if (!options?.allowNullAt) throw new Error("null at");
      return { at: null, id };
    }
    const at = String(rawAt).trim();
    if (!at || Number.isNaN(Date.parse(at))) throw new Error("invalid at");
    return { at, id };
  } catch {
    throw productLinkError("分页游标格式无效，请刷新列表重试", 400, "PRODUCT_LINK_CURSOR_INVALID");
  }
}

export function normalizeProductLinkSearchQuery(raw: string | null | undefined): string {
  return String(raw ?? "").normalize("NFKC").trim().slice(0, 80);
}

export function clampProductLinkPageLimit(raw: unknown, defaultLimit = 50): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return defaultLimit;
  return Math.max(1, Math.min(Math.trunc(num), 100));
}

export interface ProductLinkGovernanceRepository {
  checkConsumerLinkability(principal: IdentityPrincipal, productIds: readonly string[]): Promise<readonly ProductLinkabilityItem[]>;
  listConsumerLinkRequests(principal: IdentityPrincipal): Promise<readonly ConsumerProductLinkRequestItem[]>;
  createConsumerLinkRequest(principal: IdentityPrincipal, input: ConsumerLinkRequestInput): Promise<ConsumerProductLinkRequestItem>;

  getStoreLinkSettings(principal: IdentityPrincipal): Promise<StoreProductLinkSettings>;
  setStoreLinkPolicy(principal: IdentityPrincipal, policy: StoreLinkPolicy): Promise<StoreProductLinkSettings>;
  setStoreProductLinkOverride(
    principal: IdentityPrincipal,
    productId: string,
    policy: ProductLinkOverride,
  ): Promise<StoreProductLinkSettings>;
  listStoreLinkAuthorizations(
    principal: IdentityPrincipal,
    query: StoreLinkAuthorizationsPageQuery,
  ): Promise<StoreLinkAuthorizationsPageResult>;
  reviewStoreLinkAuthorization(
    principal: IdentityPrincipal,
    authId: string,
    input: StoreLinkReviewInput,
  ): Promise<{ readonly item: StoreProductLinkAuthItem; readonly replayed: boolean }>;
  listStoreLinkedCreations(
    principal: IdentityPrincipal,
    query: StoreLinkedCreationsPageQuery,
  ): Promise<StoreLinkedCreationsPageResult>;
  unlinkStoreCreationProducts(
    principal: IdentityPrincipal,
    creationId: string,
    input: StoreUnlinkInput,
  ): Promise<{ readonly creation_id: string; readonly removed_product_ids: readonly string[]; readonly replayed: boolean }>;
}
