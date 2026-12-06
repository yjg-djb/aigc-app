import { createHash } from "node:crypto";

export type AccountRole = "consumer" | "merchant" | "admin";
export type AuthenticatorAssuranceLevel = "aal1" | "aal2" | null;

export interface AuthenticationMethod {
  readonly method: string;
  readonly timestamp: number;
}

export interface IdentityPrincipal {
  readonly accountDomain?: "consumer" | "store" | "platform";
  readonly accountId: string;
  readonly subject: string;
  readonly issuer: string;
  readonly email: string | null;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly role: AccountRole;
  readonly assuranceLevel: AuthenticatorAssuranceLevel;
  readonly authenticationMethods: readonly AuthenticationMethod[];
  /** When the user last entered credentials (the token's auth_time, seconds); a refresh does not move it. */
  readonly authenticatedAt?: number;
}

export interface AccountProfile {
  readonly display_name: string;
  readonly bio: string | null;
  readonly avatar_url: string | null;
  readonly version: number;
  readonly account_status: "active" | "suspended" | "deletion_scheduled" | "deletion_executing" | "deleted";
  readonly updated_at: string | null;
}

export interface AccountPreferences {
  readonly auto_save_creations: boolean;
  readonly publish_public_by_default: boolean;
  readonly personalized_recommendations: boolean;
  readonly analytics_consent: boolean;
  readonly discoverable_profile: boolean;
  readonly version: number;
  readonly updated_at: string | null;
}

export interface AccountDataExport {
  readonly id: string;
  readonly status: "pending" | "processing" | "ready" | "failed" | "cancelled" | "expired";
  readonly format: "json";
  readonly requested_at: string;
  readonly completed_at: string | null;
  readonly expires_at: string | null;
  readonly size_bytes: number | null;
  readonly error_code: string | null;
}

export interface AccountDeletionRequest {
  readonly id: string;
  readonly status: "scheduled" | "executing" | "cancelled" | "completed" | "failed";
  readonly version: number;
  readonly requested_at: string;
  readonly scheduled_for: string;
  readonly cancelled_at: string | null;
}

export interface AccountCenter {
  readonly profile: AccountProfile;
  readonly preferences: AccountPreferences;
  readonly exports: readonly AccountDataExport[];
  readonly deletion: AccountDeletionRequest | null;
}

export interface AccountProfileInput {
  readonly expected_version: number;
  readonly display_name: string;
  readonly bio: string | null;
  readonly avatar_url: string | null;
  readonly idempotency_key: string;
}

export interface AccountPreferencesInput extends Omit<AccountPreferences,"version" | "updated_at"> {
  readonly expected_version: number;
  readonly idempotency_key: string;
}

export interface AccountMutationResult<T> {
  readonly item: T;
  readonly replayed: boolean;
}

export interface AccountExportDownload {
  readonly filename: string;
  readonly inline_data: unknown;
}

export interface AccountRepository {
  ensureIdentity(principal: IdentityPrincipal): Promise<void>;
  getCenter(accountId: string): Promise<AccountCenter>;
  updateProfile(accountId: string, input: AccountProfileInput, fingerprint: string): Promise<AccountMutationResult<AccountProfile>>;
  updatePreferences(accountId: string, input: AccountPreferencesInput, fingerprint: string): Promise<AccountMutationResult<AccountPreferences>>;
  requestExport(accountId: string, idempotencyKey: string, fingerprint: string): Promise<AccountDataExport>;
  downloadExport(accountId: string, exportId: string): Promise<AccountExportDownload>;
  requestDeletion(accountId: string, idempotencyKey: string, fingerprint: string, principal?: IdentityPrincipal): Promise<AccountDeletionRequest>;
  cancelDeletion(accountId: string, requestId: string, expectedVersion: number, idempotencyKey: string, fingerprint: string, principal?: IdentityPrincipal): Promise<AccountDeletionRequest>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const HTTPS_URL_PATTERN = /^https:\/\/[^\s]{1,2039}$/iu;

export function accountError(message: string, statusCode = 400, code = "ACCOUNT_INPUT_INVALID"): Error {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

export function isAccountEditableStatus(status: unknown): boolean {
  return status === "active" || status === "deletion_scheduled";
}

export function assertAccountEditableStatus(status: unknown): void {
  if (!isAccountEditableStatus(status)) {
    throw accountError("当前账号状态不允许修改资料或偏好，请重新读取账号状态",409,"ACCOUNT_WRITE_UNAVAILABLE");
  }
}

export function assertAccountDeletionRequestable(status: unknown, hasActiveRequest: boolean): void {
  if (status !== "active" || hasActiveRequest) {
    throw accountError("当前账号已有注销进度或状态已变化，请重新载入",409,"ACCOUNT_DELETION_NOT_REQUESTABLE");
  }
}

export function assertAccountDeletionCancellable(status: unknown): void {
  if (status !== "deletion_scheduled") {
    throw accountError("注销申请状态已变化，请重新载入",409,"ACCOUNT_DELETION_NOT_CANCELLABLE");
  }
}

export function requireAccountUuid(value: unknown, label = "请求标识"): string {
  const normalized = String(value || "").trim().toLowerCase();
  if (!UUID_PATTERN.test(normalized)) throw accountError(`${label}无效`,400,"ACCOUNT_ID_INVALID");
  return normalized;
}

function boundedText(value: unknown, label: string, max: number, required = false): string | null {
  const normalized = String(value ?? "").trim();
  if ((required && !normalized) || normalized.length > max) {
    throw accountError(`${label}${required ? `需填写且不超过 ${max} 个字符` : `不能超过 ${max} 个字符`}`,400,"ACCOUNT_PROFILE_INVALID");
  }
  return normalized || null;
}

function requiredBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw accountError(`${label}设置无效`,400,"ACCOUNT_PREFERENCES_INVALID");
  return value;
}

export function requireAccountUpdateVersion(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value >= Number.MAX_SAFE_INTEGER) {
    throw accountError("更新版本无效，请重新载入最新资料",400,"ACCOUNT_VERSION_INVALID");
  }
  return value;
}

export function normalizeAccountProfileInput(body: Record<string,unknown>): AccountProfileInput {
  const avatarUrl = boundedText(body.avatar_url,"头像地址",2048);
  if (avatarUrl && !HTTPS_URL_PATTERN.test(avatarUrl)) {
    throw accountError("头像必须使用安全的 HTTPS 地址",400,"ACCOUNT_AVATAR_URL_INVALID");
  }
  return {
    expected_version:requireAccountUpdateVersion(body.expected_version),
    display_name:boundedText(body.display_name,"昵称",40,true) || "用户",
    bio:boundedText(body.bio,"个人简介",160),
    avatar_url:avatarUrl,
    idempotency_key:requireAccountUuid(body.idempotency_key,"幂等键"),
  };
}

export function normalizeAccountPreferencesInput(body: Record<string,unknown>): AccountPreferencesInput {
  return {
    expected_version:requireAccountUpdateVersion(body.expected_version),
    auto_save_creations:requiredBoolean(body.auto_save_creations,"自动保存"),
    publish_public_by_default:requiredBoolean(body.publish_public_by_default,"默认公开"),
    personalized_recommendations:requiredBoolean(body.personalized_recommendations,"个性化推荐"),
    analytics_consent:requiredBoolean(body.analytics_consent,"使用分析"),
    discoverable_profile:requiredBoolean(body.discoverable_profile,"公开搜索"),
    idempotency_key:requireAccountUuid(body.idempotency_key,"幂等键"),
  };
}

export function accountActionFingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function assertRecentAuthentication(principal: IdentityPrincipal, nowSeconds = Math.floor(Date.now()/1000)): void {
  const accepted = new Set(["password","pwd","otp","totp","oauth","magiclink","sso/saml","email/signup"]);
  const timely = (timestamp: unknown) => typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0
    && timestamp <= nowSeconds && nowSeconds-timestamp <= 600;
  // The App's SMS and password sign-in tokens carry auth_time (set only when credentials are entered, never by a
  // refresh) but no amr; either a timely amr entry or a timely auth_time is evidence of a recent sign-in.
  const recent = Number.isFinite(nowSeconds) && nowSeconds > 0 && nowSeconds <= Number.MAX_SAFE_INTEGER
    && (principal.authenticationMethods.some(item => accepted.has(item.method) && timely(item.timestamp)) || timely(principal.authenticatedAt));
  if (!recent) {
    throw accountError("此操作需要最近 10 分钟内完成重新登录、验证码或 MFA 验证",403,"ACCOUNT_RECENT_AUTH_REQUIRED");
  }
}

/** Store accounts sign in with a password only (no one-time code); money-moving store actions instead require that
 * the password was entered within the last 10 minutes. The login service sets auth_time only on a real sign-in. */
export const STORE_RECENT_AUTH_SECONDS = 600;
export function assertRecentStoreAuthentication(principal: IdentityPrincipal, nowSeconds = Math.floor(Date.now()/1000)): void {
  const at = principal.authenticatedAt;
  if (typeof at !== "number" || !Number.isFinite(at) || at <= 0 || at > nowSeconds + 60 || nowSeconds - at > STORE_RECENT_AUTH_SECONDS) {
    throw accountError("为保护资金安全，请重新输入密码后再操作",403,"STORE_RECENT_AUTH_REQUIRED");
  }
}

export function requirePlatformAdmin(principal: IdentityPrincipal): void {
  if (principal.role !== "admin") {
    throw accountError("当前账号没有平台审核权限",403,"PLATFORM_ADMIN_REQUIRED");
  }
  if (principal.assuranceLevel !== "aal2") {
    throw accountError("平台管理员操作需要双重验证",403,"AAL2_REQUIRED");
  }
}
