import { createHash, createHmac } from "node:crypto";
import type { IdentityPrincipal } from "./account.ts";

export const TRUST_DEFAULT_UNVERIFIED_AI_MONTHLY_LIMIT = 10;
export const TRUST_DEFAULT_VERIFIED_AI_MONTHLY_LIMIT = 30;
export const TRUST_MAX_AI_MONTHLY_LIMIT = 10_000;
export const TRUST_ID_HMAC_MIN_KEY_LENGTH = 32;
export const TRUST_ID_LEGACY_DEFAULT_SALT = "ido-trust-identity-v1-salt";
const TRUST_ID_KEY_VERSION_PATTERN = /^[a-zA-Z0-9_-]{1,16}$/u;

/** Generous anti-abuse thresholds calibrated to protect merchants & platform without harming normal shoppers. */
export const TRUST_RISK_LIMITS = Object.freeze({
  maxPendingPaymentOrders: 5,
  cancelCooldownWindowHours: 24,
  cancelCooldownThreshold: 8,
  cancelCooldownMinutes: 30,
  reviewMinDirectAmountYuan: 1,
  reviewSamePhoneStore7dLimit: 5,
  reviewNewUnverifiedDays: 3,
  afterSale30dCountThreshold: 5,
  afterSale30dOrderMinCount: 5,
  afterSale30dRefundRate: 0.6,
});

export type TrustIdentityLevel = "L1" | "L2";
export type RealNameVerificationStatus = "unverified" | "pending" | "approved" | "rejected";
export type CreatorCertificationStatus = "none" | "pending" | "approved" | "rejected";
export type TrustPrivateFilePurpose = "id_front" | "id_back" | "business_license";
export type StoreRenewalStatus = "pending" | "approved" | "rejected";
export type TrustImageContentType = "image/jpeg" | "image/png" | "image/webp";

export interface TrustError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly expose: boolean;
  readonly details?: Readonly<Record<string, unknown>>;
}

export function trustError(
  message: string,
  statusCode = 400,
  code = "TRUST_GOVERNANCE_ERROR",
  details?: Readonly<Record<string, unknown>>,
): TrustError {
  return Object.assign(new Error(message), {
    statusCode,
    code,
    expose: true,
    ...(details ? { details } : {}),
  });
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
export function requireTrustUuid(value: unknown, label = "记录标识"): string {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!UUID_PATTERN.test(normalized)) throw trustError(`${label}格式无效`, 400, "TRUST_ID_INVALID");
  return normalized;
}

const GB11643_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2] as const;
const GB11643_CHECK_CHARS = "10X98765432";
const VALID_CHINA_PROVINCE_PREFIXES = new Set([
  "11", "12", "13", "14", "15",
  "21", "22", "23",
  "31", "32", "33", "34", "35", "36", "37",
  "41", "42", "43", "44", "45", "46",
  "50", "51", "52", "53", "54",
  "61", "62", "63", "64", "65",
  "71", "81", "82",
]);

export interface ValidatedChineseId {
  readonly normalized: string;
  readonly masked: string;
  readonly birthDate: string;
}

/** Strict GB 11643-1999 18-digit resident ID validation (region + calendar date + ISO 7064 MOD 11-2 check digit). */
export function validateChineseIdNumber(raw: unknown, now: Date = new Date()): ValidatedChineseId {
  const normalized = String(raw ?? "").normalize("NFKC").replace(/\s+/gu, "").toUpperCase();
  if (!/^\d{17}[\dX]$/u.test(normalized)) {
    throw trustError("请输入有效的 18 位中国大陆居民身份证号", 400, "REAL_NAME_ID_INVALID");
  }
  const province = normalized.slice(0, 2);
  if (!VALID_CHINA_PROVINCE_PREFIXES.has(province)) {
    throw trustError("身份证号行政区划代码无效", 400, "REAL_NAME_ID_INVALID");
  }
  const year = Number(normalized.slice(6, 10));
  const month = Number(normalized.slice(10, 12));
  const day = Number(normalized.slice(12, 14));
  const birth = new Date(Date.UTC(year, month - 1, day));
  if (
    birth.getUTCFullYear() !== year
    || birth.getUTCMonth() + 1 !== month
    || birth.getUTCDate() !== day
  ) {
    throw trustError("身份证号出生日期无效", 400, "REAL_NAME_ID_INVALID");
  }
  const currentYear = now.getUTCFullYear();
  if (year < currentYear - 120 || birth.getTime() > now.getTime()) {
    throw trustError("身份证号出生日期超出合理范围", 400, "REAL_NAME_ID_INVALID");
  }
  const ageYears = (now.getTime() - birth.getTime()) / (365.2425 * 86_400_000);
  if (ageYears < 14) {
    throw trustError("实名认证须年满 14 周岁", 400, "REAL_NAME_UNDERAGE");
  }
  let sum = 0;
  for (let i = 0; i < 17; i += 1) {
    sum += Number(normalized[i]) * GB11643_WEIGHTS[i]!;
  }
  const expectedCheck = GB11643_CHECK_CHARS[sum % 11];
  if (normalized[17] !== expectedCheck) {
    throw trustError("身份证号校验位不正确，请核对后重新输入", 400, "REAL_NAME_ID_CHECKSUM_INVALID");
  }
  return {
    normalized,
    masked: maskChineseIdNumber(normalized),
    birthDate: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  };
}

export function maskChineseIdNumber(normalized: string): string {
  const clean = normalized.trim().toUpperCase();
  if (clean.length < 8) return "****";
  return `${clean.slice(0, 4)}${"*".repeat(Math.max(4, clean.length - 8))}${clean.slice(-4)}`;
}

export function validateChineseRealName(raw: unknown): { readonly normalized: string; readonly masked: string } {
  const normalized = String(raw ?? "").normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (normalized.length < 2 || normalized.length > 40) {
    throw trustError("请填写真实姓名（2 至 40 个字符）", 400, "REAL_NAME_INVALID");
  }
  if (!/^[\p{Script=Han}·•.\sA-Za-z]{2,40}$/u.test(normalized) || /\d/u.test(normalized)) {
    throw trustError("真实姓名仅支持汉字、间隔号或字母", 400, "REAL_NAME_INVALID");
  }
  return { normalized, masked: maskChineseName(normalized) };
}

export function maskChineseName(name: string): string {
  const chars = Array.from(name.trim());
  if (chars.length <= 1) return "*";
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${"*".repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

export interface TrustIdPreviousKeySpec {
  readonly version: string;
  readonly kind: "hmac" | "legacy_sha256";
  readonly secret: string;
}

export interface ResolvedTrustIdHashConfig {
  readonly activeKey: string;
  readonly activeVersion: string;
  readonly previousKeys: readonly TrustIdPreviousKeySpec[];
}

export interface ChineseIdHashBundle {
  readonly currentHash: string;
  readonly keyVersion: string;
  readonly candidateHashes: readonly string[];
}

function assertValidHmacKey(rawKey: string, label = "TRUST_ID_HMAC_KEY"): string {
  const key = rawKey.trim();
  if (key.length < TRUST_ID_HMAC_MIN_KEY_LENGTH || key === TRUST_ID_LEGACY_DEFAULT_SALT) {
    throw trustError(
      `实名认证服务密钥未正确配置（${label} 须为至少 ${TRUST_ID_HMAC_MIN_KEY_LENGTH} 位部署密钥），实名认证功能当前暂停，不影响普通浏览与购物`,
      503,
      "REAL_NAME_SERVICE_UNCONFIGURED",
    );
  }
  return key;
}

function assertValidKeyVersion(rawVersion: string | undefined): string {
  const version = String(rawVersion ?? "v1").trim() || "v1";
  if (!TRUST_ID_KEY_VERSION_PATTERN.test(version)) {
    throw trustError(
      "实名认证密钥版本配置无效，实名认证功能当前暂停",
      503,
      "REAL_NAME_SERVICE_UNCONFIGURED",
    );
  }
  return version;
}

/**
 * Resolve deployment-injected versioned HMAC configuration for real-name ID deduplication.
 * Fails closed (503 REAL_NAME_SERVICE_UNCONFIGURED) whenever TRUST_ID_HMAC_KEY is missing,
 * shorter than 32 characters, or uses the removed hardcoded fallback salt.
 *
 * Key rotation format via TRUST_ID_HMAC_PREVIOUS_KEYS (comma-separated):
 * - `<version>:<32+ char secret>` -> versioned HMAC-SHA256 key kept for 1-ID-1-account overlap
 * - `legacy_sha256:<old_salt>` -> explicit opt-in compatibility digest for pre-HMAC rows
 */
export function resolveTrustIdHashConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ResolvedTrustIdHashConfig {
  const activeKey = assertValidHmacKey(String(env.TRUST_ID_HMAC_KEY ?? ""));
  const activeVersion = assertValidKeyVersion(env.TRUST_ID_HMAC_KEY_VERSION);
  const previousKeys: TrustIdPreviousKeySpec[] = [];
  const rawPrev = String(env.TRUST_ID_HMAC_PREVIOUS_KEYS ?? "").trim();
  if (rawPrev) {
    for (const rawEntry of rawPrev.split(",")) {
      const entry = rawEntry.trim();
      if (!entry) continue;
      const sep = entry.indexOf(":");
      if (sep <= 0 || sep >= entry.length - 1) {
        throw trustError(
          "实名认证轮换历史密钥格式无效，实名认证功能当前暂停",
          503,
          "REAL_NAME_SERVICE_UNCONFIGURED",
        );
      }
      const ver = entry.slice(0, sep).trim();
      const secret = entry.slice(sep + 1).trim();
      if (ver === "legacy_sha256") {
        if (!secret) {
          throw trustError("实名认证兼容盐配置无效", 503, "REAL_NAME_SERVICE_UNCONFIGURED");
        }
        previousKeys.push({ version: ver, kind: "legacy_sha256", secret });
      } else {
        assertValidKeyVersion(ver);
        assertValidHmacKey(secret, `TRUST_ID_HMAC_PREVIOUS_KEYS(${ver})`);
        previousKeys.push({ version: ver, kind: "hmac", secret });
      }
    }
  }
  const legacySalt = String(env.TRUST_ID_LEGACY_HASH_SALT ?? "").trim();
  if (legacySalt) {
    previousKeys.push({ version: "legacy_sha256", kind: "legacy_sha256", secret: legacySalt });
  }
  return { activeKey, activeVersion, previousKeys };
}

export function computeVersionedChineseIdHmac(normalizedId: string, key: string, version = "v1"): string {
  const validKey = assertValidHmacKey(key);
  const validVersion = assertValidKeyVersion(version);
  return createHmac("sha256", validKey)
    .update(`${validVersion}:${normalizedId.trim().toUpperCase()}`)
    .digest("hex");
}

export function hashChineseIdNumber(
  normalizedId: string,
  options?: {
    readonly key?: string;
    readonly version?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
  },
): string {
  if (options?.key !== undefined) {
    return computeVersionedChineseIdHmac(normalizedId, options.key, options.version ?? "v1");
  }
  const cfg = resolveTrustIdHashConfig(options?.env ?? process.env);
  return computeVersionedChineseIdHmac(normalizedId, cfg.activeKey, cfg.activeVersion);
}

/**
 * Compute active versioned HMAC digest plus all previous/legacy candidate hashes for rotation-safe
 * 1-ID-1-account uniqueness and self-dealing checks.
 */
export function computeChineseIdHashBundle(
  normalizedId: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): ChineseIdHashBundle {
  const clean = normalizedId.trim().toUpperCase();
  const cfg = resolveTrustIdHashConfig(env);
  const currentHash = computeVersionedChineseIdHmac(clean, cfg.activeKey, cfg.activeVersion);
  const candidates = new Set<string>([currentHash]);
  for (const prev of cfg.previousKeys) {
    if (prev.kind === "legacy_sha256") {
      candidates.add(createHash("sha256").update(`${prev.secret}:${clean}`).digest("hex"));
    } else {
      candidates.add(computeVersionedChineseIdHmac(clean, prev.secret, prev.version));
    }
  }
  return {
    currentHash,
    keyVersion: cfg.activeVersion,
    candidateHashes: [...candidates],
  };
}

export function assertTrustConsentHeader(headerValue: unknown): void {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (String(raw ?? "").trim().toLowerCase() !== "accepted") {
    throw trustError("请先阅读并勾选同意实名认证隐私保护协议后再上传证件照片", 400, "REAL_NAME_CONSENT_REQUIRED");
  }
}

const GB32100_CHARSET = "0123456789ABCDEFGHJKLMNPQRTUWXY";
const GB32100_WEIGHTS = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28] as const;

export interface ValidatedUnifiedSocialCreditCode {
  readonly normalized: string;
  readonly masked: string;
}

/** Strict GB 32100-2015 18-character Unified Social Credit Code validator (format + MOD 31 check character). */
export function validateUnifiedSocialCreditCode(raw: unknown): ValidatedUnifiedSocialCreditCode {
  const normalized = String(raw ?? "").normalize("NFKC").replace(/\s+/gu, "").toUpperCase();
  if (!/^[159Y][1239][0-9]{6}[0-9A-HJ-NPQRTUWXY]{10}$/u.test(normalized)) {
    throw trustError("请输入有效的 18 位统一社会信用代码（GB 32100）", 400, "STORE_CREDIT_CODE_INVALID");
  }
  let sum = 0;
  for (let i = 0; i < 17; i += 1) {
    const idx = GB32100_CHARSET.indexOf(normalized[i]!);
    if (idx < 0) throw trustError("统一社会信用代码包含不支持的字符", 400, "STORE_CREDIT_CODE_INVALID");
    sum += idx * GB32100_WEIGHTS[i]!;
  }
  const remainder = (31 - (sum % 31)) % 31;
  const expectedCheck = GB32100_CHARSET[remainder];
  if (normalized[17] !== expectedCheck) {
    throw trustError("统一社会信用代码校验位不正确，请核对营业执照", 400, "STORE_CREDIT_CODE_CHECKSUM_INVALID");
  }
  return { normalized, masked: maskCreditCode(normalized) };
}

export function maskCreditCode(code: string): string {
  const clean = code.trim().toUpperCase();
  if (clean.length !== 18) return clean ? `${clean.slice(0, 4)}****` : "";
  return `${clean.slice(0, 6)}********${clean.slice(-4)}`;
}

export interface IdentityVerificationProviderInput {
  readonly userId: string;
  readonly realName: string;
  readonly idNumber: string;
}

export interface IdentityVerificationProviderOutcome {
  readonly provider: string;
  readonly decision: "pending" | "approved" | "rejected";
  readonly providerRef: string | null;
  readonly reason: string | null;
}

/** Pluggable identity verification provider interface — swap Aliyun / Tencent 3-factor later with zero schema changes. */
export interface IdentityVerificationProvider {
  readonly name: string;
  readonly mode: "manual_review" | "auto_3factor";
  verify(input: IdentityVerificationProviderInput): Promise<IdentityVerificationProviderOutcome>;
}

export const manualReviewIdentityProvider: IdentityVerificationProvider = {
  name: "manual_review",
  mode: "manual_review",
  async verify() {
    return {
      provider: "manual_review",
      decision: "pending",
      providerRef: null,
      reason: null,
    };
  },
};

export function resolveIdentityVerificationProvider(
  env: Readonly<Record<string, string | undefined>> = process.env,
): IdentityVerificationProvider {
  const mode = String(env.TRUST_IDENTITY_PROVIDER || "manual_review").trim().toLowerCase();
  if (mode === "manual_review" || !mode) return manualReviewIdentityProvider;
  // External 3-factor adapters can be registered here when configured in production; fail safely to manual_review if unconfigured.
  return manualReviewIdentityProvider;
}

export interface ValidatedTrustImage {
  readonly fileName: string;
  readonly contentType: TrustImageContentType;
  readonly byteLength: number;
  readonly sha256: string;
  readonly bytes: Buffer;
}

function sniffImageType(bytes: Uint8Array): TrustImageContentType | null {
  if (bytes.length < 16) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return "image/png";
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return "image/webp";
  return null;
}

export function validateTrustPrivateImage(
  fileNameRaw: unknown,
  contentTypeRaw: unknown,
  bytes: Uint8Array,
): ValidatedTrustImage {
  if (!bytes || bytes.byteLength < 16 || bytes.byteLength > 8 * 1024 * 1024) {
    throw trustError("证件图片大小须在 16 字节至 8 MB 之间", 400, "TRUST_FILE_SIZE_INVALID");
  }
  const declared = String(contentTypeRaw ?? "").split(";", 1)[0]!.trim().toLowerCase();
  const detected = sniffImageType(bytes);
  if (!detected || (declared && declared !== detected && !(declared === "image/jpg" && detected === "image/jpeg"))) {
    throw trustError("仅支持有效的 JPG、PNG 或 WebP 图片文件", 400, "TRUST_FILE_TYPE_INVALID");
  }
  const safeName = String(fileNameRaw ?? "document")
    .normalize("NFKC")
    .replace(/[/\\:*?"<>|\r\n\t]+/gu, "_")
    .trim()
    .slice(0, 120) || "document";
  const buffer = Buffer.from(bytes);
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  return {
    fileName: safeName,
    contentType: detected,
    byteLength: buffer.byteLength,
    sha256,
    bytes: buffer,
  };
}

export function validateTrustPrivateFilePurpose(raw: unknown): TrustPrivateFilePurpose {
  const value = String(raw ?? "").trim().toLowerCase();
  if (value === "id_front" || value === "id_back" || value === "business_license") return value;
  throw trustError("证件文件用途无效", 400, "TRUST_FILE_PURPOSE_INVALID");
}

export interface TrustAiQuotaSettings {
  readonly unverified_monthly_limit: number;
  readonly verified_monthly_limit: number;
  readonly version: number;
  readonly updated_at: string;
}

export interface TrustAiQuotaUpdateInput {
  readonly unverified_monthly_limit: number;
  readonly verified_monthly_limit: number;
  readonly expected_version: number;
  readonly reason: string;
  readonly idempotency_key: string;
}

export function normalizeTrustAiQuotaUpdate(body: unknown, headerKey?: unknown): TrustAiQuotaUpdateInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw trustError("AI 实名额度配置格式无效", 400, "TRUST_AI_QUOTA_INVALID");
  }
  const source = body as Record<string, unknown>;
  const unverified = Number(source.unverified_monthly_limit);
  const verified = Number(source.verified_monthly_limit);
  const expectedVersion = Number(source.expected_version);
  const reason = String(source.reason ?? "").normalize("NFKC").trim();
  const bodyKey = requireTrustUuid(source.idempotency_key, "幂等键");
  const normalizedHeader = headerKey ? requireTrustUuid(Array.isArray(headerKey) ? headerKey[0] : headerKey, "请求头幂等键") : bodyKey;
  if (normalizedHeader !== bodyKey) {
    throw trustError("请求头与请求体的幂等键不一致", 400, "TRUST_IDEMPOTENCY_KEY_MISMATCH");
  }
  if (!Number.isSafeInteger(unverified) || unverified < 0 || unverified > TRUST_MAX_AI_MONTHLY_LIMIT) {
    throw trustError(`未实名用户每月免费 AI 次数须为 0 至 ${TRUST_MAX_AI_MONTHLY_LIMIT} 的整数`, 400, "TRUST_AI_QUOTA_INVALID");
  }
  if (!Number.isSafeInteger(verified) || verified < 0 || verified > TRUST_MAX_AI_MONTHLY_LIMIT) {
    throw trustError(`已实名用户每月免费 AI 次数须为 0 至 ${TRUST_MAX_AI_MONTHLY_LIMIT} 的整数`, 400, "TRUST_AI_QUOTA_INVALID");
  }
  if (verified < unverified) {
    throw trustError("已实名用户每月免费 AI 次数不能低于未实名用户", 400, "TRUST_AI_QUOTA_INVALID");
  }
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    throw trustError("配置版本号无效，请刷新后重试", 400, "TRUST_AI_QUOTA_VERSION_INVALID");
  }
  if (reason.length < 4 || reason.length > 500) {
    throw trustError("变更原因须为 4 至 500 个字符", 400, "TRUST_REASON_INVALID");
  }
  return {
    unverified_monthly_limit: unverified,
    verified_monthly_limit: verified,
    expected_version: expectedVersion,
    reason,
    idempotency_key: bodyKey,
  };
}

export interface CreatorCertificationInput {
  readonly display_title: string;
  readonly bio: string;
  readonly specialties: readonly string[];
  readonly portfolio_note: string;
}

export function normalizeCreatorCertificationInput(body: unknown): CreatorCertificationInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw trustError("创作者认证资料格式无效", 400, "CREATOR_CERT_INVALID");
  }
  const source = body as Record<string, unknown>;
  const displayTitle = String(source.display_title ?? "").normalize("NFKC").trim();
  const bio = String(source.bio ?? "").normalize("NFKC").trim();
  const portfolioNote = String(source.portfolio_note ?? "").normalize("NFKC").trim();
  const specialties = Array.isArray(source.specialties)
    ? [...new Set(source.specialties.map(v => String(v ?? "").normalize("NFKC").trim()).filter(v => v.length >= 1 && v.length <= 24))].slice(0, 6)
    : [];
  if (displayTitle.length < 2 || displayTitle.length > 40) {
    throw trustError("创作者头衔/认证称号须为 2 至 40 个字符", 400, "CREATOR_CERT_INVALID");
  }
  if (bio.length < 8 || bio.length > 400) {
    throw trustError("个人创作简介须为 8 至 400 个字符", 400, "CREATOR_CERT_INVALID");
  }
  if (specialties.length < 1) {
    throw trustError("请至少选择或填写 1 个擅长方向", 400, "CREATOR_CERT_INVALID");
  }
  if (portfolioNote.length > 500) {
    throw trustError("代表作说明不能超过 500 个字符", 400, "CREATOR_CERT_INVALID");
  }
  return { display_title: displayTitle, bio, specialties, portfolio_note: portfolioNote };
}

export interface StoreQualificationRenewalInput {
  readonly entity_type: "company" | "sole_proprietor";
  readonly entity_name: string;
  readonly credit_code: string;
  readonly legal_rep_name: string;
  readonly license_file_id: string | null;
  readonly requested_expires_at: string;
  readonly note: string;
}

export function normalizeStoreRenewalInput(body: unknown): StoreQualificationRenewalInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw trustError("店铺资质续期资料格式无效", 400, "STORE_RENEWAL_INVALID");
  }
  const source = body as Record<string, unknown>;
  const entityType = String(source.entity_type ?? "company").trim();
  if (entityType !== "company" && entityType !== "sole_proprietor") {
    throw trustError("店铺资质续期仅支持企业或个体工商户主体", 400, "STORE_RENEWAL_INVALID");
  }
  const entityName = String(source.entity_name ?? "").normalize("NFKC").trim();
  if (entityName.length < 2 || entityName.length > 120) {
    throw trustError("主体名称须为 2 至 120 个字符", 400, "STORE_RENEWAL_INVALID");
  }
  const credit = validateUnifiedSocialCreditCode(source.credit_code);
  const legalRepName = String(source.legal_rep_name ?? "").normalize("NFKC").trim();
  if (legalRepName.length < 2 || legalRepName.length > 40) {
    throw trustError("法定代表人/经营者姓名须为 2 至 40 个字符", 400, "STORE_RENEWAL_INVALID");
  }
  const licenseFileId = source.license_file_id ? requireTrustUuid(source.license_file_id, "营业执照文件") : null;
  const expiresMs = Date.parse(String(source.requested_expires_at ?? ""));
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
    throw trustError("新资质有效期必须晚于当前时间", 400, "STORE_RENEWAL_INVALID");
  }
  const note = String(source.note ?? "").normalize("NFKC").trim().slice(0, 500);
  return {
    entity_type: entityType,
    entity_name: entityName,
    credit_code: credit.normalized,
    legal_rep_name: legalRepName,
    license_file_id: licenseFileId,
    requested_expires_at: new Date(expiresMs).toISOString(),
    note,
  };
}

export interface UserRiskControlInput {
  readonly restrict_review_direct: boolean;
  readonly restrict_fast_refund: boolean;
  readonly restrict_checkout: boolean;
  readonly risk_note: string;
  readonly expected_version: number;
  readonly reason: string;
  readonly idempotency_key: string;
}

export function normalizeUserRiskControlInput(body: unknown, headerKey?: unknown): UserRiskControlInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw trustError("风控配置格式无效", 400, "USER_RISK_CONTROL_INVALID");
  }
  const source = body as Record<string, unknown>;
  const expectedVersion = Number(source.expected_version ?? 1);
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    throw trustError("风控版本号无效，请刷新重试", 400, "USER_RISK_CONTROL_VERSION_INVALID");
  }
  const reason = String(source.reason ?? "").normalize("NFKC").trim();
  if (reason.length < 4 || reason.length > 500) {
    throw trustError("风控调整原因须为 4 至 500 个字符", 400, "TRUST_REASON_INVALID");
  }
  const bodyKey = requireTrustUuid(source.idempotency_key, "幂等键");
  const normalizedHeader = headerKey ? requireTrustUuid(Array.isArray(headerKey) ? headerKey[0] : headerKey, "请求头幂等键") : bodyKey;
  if (normalizedHeader !== bodyKey) {
    throw trustError("请求头与请求体的幂等键不一致", 400, "TRUST_IDEMPOTENCY_KEY_MISMATCH");
  }
  return {
    restrict_review_direct: Boolean(source.restrict_review_direct),
    restrict_fast_refund: Boolean(source.restrict_fast_refund),
    restrict_checkout: Boolean(source.restrict_checkout),
    risk_note: String(source.risk_note ?? "").normalize("NFKC").trim().slice(0, 500),
    expected_version: expectedVersion,
    reason,
    idempotency_key: bodyKey,
  };
}

export interface TrustRiskAssessment {
  readonly reviewRequiresModeration: boolean;
  readonly reviewReasons: readonly string[];
  readonly disableFastRefund: boolean;
  readonly fastRefundReasons: readonly string[];
}

export function evaluateReviewRisk(input: {
  readonly paidAmountYuan: number;
  readonly samePhoneStoreReviews7d: number;
  readonly accountAgeDays: number;
  readonly isVerifiedL2: boolean;
  readonly rating: number;
  readonly adminRestrictReviewDirect: boolean;
}): { readonly requireModeration: boolean; readonly reasons: readonly string[] } {
  const reasons: string[] = [];
  if (input.adminRestrictReviewDirect) reasons.push("admin_review_restriction");
  if (input.paidAmountYuan < TRUST_RISK_LIMITS.reviewMinDirectAmountYuan) reasons.push("ultra_low_amount");
  if (input.samePhoneStoreReviews7d >= TRUST_RISK_LIMITS.reviewSamePhoneStore7dLimit) reasons.push("same_phone_high_frequency");
  if (!input.isVerifiedL2 && input.accountAgeDays < TRUST_RISK_LIMITS.reviewNewUnverifiedDays && input.rating <= 2) {
    reasons.push("new_unverified_low_rating");
  }
  return { requireModeration: reasons.length > 0, reasons };
}

export function evaluateAfterSaleFastRefundRisk(input: {
  readonly afterSales30d: number;
  readonly orders30d: number;
  readonly adminRestrictFastRefund: boolean;
}): { readonly disableFastRefund: boolean; readonly reasons: readonly string[] } {
  const reasons: string[] = [];
  if (input.adminRestrictFastRefund) reasons.push("admin_fast_refund_restriction");
  if (
    input.afterSales30d >= TRUST_RISK_LIMITS.afterSale30dCountThreshold
    && input.orders30d >= TRUST_RISK_LIMITS.afterSale30dOrderMinCount
    && input.afterSales30d / input.orders30d >= TRUST_RISK_LIMITS.afterSale30dRefundRate
  ) {
    reasons.push("high_frequency_after_sale_rate");
  }
  return { disableFastRefund: reasons.length > 0, reasons };
}

export interface TrustPrivateFileRecord {
  readonly id: string;
  readonly purpose: TrustPrivateFilePurpose;
  readonly file_name: string;
  readonly content_type: string;
  readonly byte_length: number;
  readonly sha256: string;
  readonly created_at?: string;
  readonly bytes?: Uint8Array;
}

export interface TrustGovernanceRepository {
  getPublicStoreCompliance(storeId: string): Promise<unknown>;
  getPublicCreatorBadge(userId: string): Promise<unknown>;
  getConsumerSnapshot(principal: IdentityPrincipal): Promise<unknown>;
  uploadConsumerFile(
    principal: IdentityPrincipal,
    purpose: TrustPrivateFilePurpose,
    image: ValidatedTrustImage,
    idempotencyKey: string,
    consentAccepted?: boolean,
  ): Promise<{ readonly replayed: boolean; readonly item: TrustPrivateFileRecord }>;
  readConsumerFile(principal: IdentityPrincipal, fileId: string): Promise<TrustPrivateFileRecord | null>;
  submitRealName(
    principal: IdentityPrincipal,
    input: {
      readonly maskedRealName: string;
      readonly maskedIdNumber: string;
      readonly idNumberHash: string;
      readonly idHashKeyVersion: string;
      readonly compatIdHashes: readonly string[];
      readonly frontFileId: string | null;
      readonly backFileId: string | null;
      readonly provider: string;
      readonly decision: "pending" | "approved" | "rejected";
      readonly providerRef: string | null;
      readonly rejectReason: string | null;
    },
  ): Promise<unknown>;
  supplementRealNameEvidence(
    principal: IdentityPrincipal,
    frontFileId: string,
    backFileId: string,
  ): Promise<unknown>;
  submitCreatorCertification(principal: IdentityPrincipal, input: CreatorCertificationInput): Promise<unknown>;
  uploadStoreLicense(principal: IdentityPrincipal, image: ValidatedTrustImage, idempotencyKey: string): Promise<{ readonly replayed: boolean; readonly item: TrustPrivateFileRecord }>;
  readStoreLicense(principal: IdentityPrincipal, fileId: string): Promise<TrustPrivateFileRecord | null>;
  listStoreRenewals(principal: IdentityPrincipal): Promise<unknown>;
  submitStoreRenewal(principal: IdentityPrincipal, input: StoreQualificationRenewalInput): Promise<unknown>;
  adminGetAiQuota(): Promise<TrustAiQuotaSettings>;
  adminUpdateAiQuota(actorId: string, input: TrustAiQuotaUpdateInput): Promise<{ readonly replayed: boolean; readonly settings: TrustAiQuotaSettings }>;
  adminListRealName(status: string, limit: number): Promise<unknown>;
  adminReviewRealName(actorId: string, id: string, decision: "approve" | "reject", reason: string, expectedVersion: number, idempotencyKey: string): Promise<{ readonly replayed: boolean; readonly item: unknown }>;
  adminListCreatorCerts(status: string, limit: number): Promise<unknown>;
  adminReviewCreatorCert(actorId: string, id: string, decision: "approve" | "reject", reason: string, expectedVersion: number, idempotencyKey: string): Promise<{ readonly replayed: boolean; readonly item: unknown }>;
  adminReadFile(actorId: string, fileId: string, kind: "identity" | "license"): Promise<TrustPrivateFileRecord | null>;
  cleanupOrphanFiles?(olderThanHours?: number): Promise<number>;
  adminGetUserTrust(userId: string): Promise<unknown>;
  adminSetUserRiskControls(actorId: string, userId: string, input: UserRiskControlInput): Promise<{ readonly replayed: boolean; readonly risk_controls: unknown }>;
  adminListStoreRenewals(storeId: string): Promise<unknown>;
  adminReviewStoreRenewal(actorId: string, storeId: string, renewalId: string, decision: "approve" | "reject", reason: string, idempotencyKey: string): Promise<{ readonly replayed: boolean; readonly item: unknown }>;
}
