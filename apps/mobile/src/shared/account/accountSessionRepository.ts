import { MobileApiError } from "../../platform/network/apiError.ts";
import type { MobileApiClient, MobileApiResponse } from "../../platform/network/apiClient.ts";
import { decodeAccountRights, type MobileAccountDeletion, type MobileAccountExport } from "./accountRights.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type MobileAccountProfile = {
  readonly displayName: string;
  readonly bio: string | null;
  readonly avatarUrl: string | null;
  readonly version: number;
  readonly accountStatus: "active" | "deletion_scheduled" | "deletion_executing" | "deleted";
  readonly updatedAt: string | null;
};

export type MobileAccountPreferences = {
  readonly autoSaveCreations: boolean;
  readonly publishPublicByDefault: boolean;
  readonly personalizedRecommendations: boolean;
  readonly analyticsConsent: boolean;
  readonly discoverableProfile: boolean;
  readonly version: number;
  readonly updatedAt: string | null;
};

export type MobileAccountCenter = {
  /** Absent on older API deployments; never derive this from a session binding. */
  readonly accountId?: string | null;
  readonly profile: MobileAccountProfile;
  readonly preferences: MobileAccountPreferences;
  readonly exportCount: number;
  readonly hasDeletionRequest: boolean;
  /** Older servers omit this field: unavailable until positively verified. */
  readonly deletionRequestAvailable?: boolean;
  readonly exports: readonly MobileAccountExport[];
  readonly deletion: MobileAccountDeletion | null;
};

export type VerifiedMobileAccount = {
  readonly account: MobileAccountCenter;
  readonly requestId: string;
  readonly traceId: string | null;
};

export type MobileAccountProfileUpdate = {
  readonly displayName: string;
  readonly bio: string;
  readonly avatarUrl: string;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
};

export type MobileAccountPreferencesUpdate = {
  readonly autoSaveCreations: boolean;
  readonly publishPublicByDefault: boolean;
  readonly personalizedRecommendations: boolean;
  readonly analyticsConsent: boolean;
  readonly discoverableProfile: boolean;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
};

export type VerifiedMobileAccountMutation = VerifiedMobileAccount & {
  readonly mutationRequestId: string;
  readonly mutationTraceId: string | null;
  readonly idempotencyKey: string;
  readonly replayed: boolean;
};

export interface MobileAccountSessionRepository {
  verify(): Promise<VerifiedMobileAccount>;
  updateProfile(input: MobileAccountProfileUpdate): Promise<VerifiedMobileAccountMutation>;
  updatePreferences(input: MobileAccountPreferencesUpdate): Promise<VerifiedMobileAccountMutation>;
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw protocolError(`${label}结构无效。`);
  }
  return value as Record<string, unknown>;
}

function stringValue(value: unknown, label: string): string {
  if (typeof value !== "string") throw protocolError(`${label}格式无效。`);
  return value;
}

function nullableString(value: unknown, label: string): string | null {
  if (value === null) return null;
  return stringValue(value, label);
}

function positiveInteger(value: unknown, label: string): number {
  if (!Number.isInteger(value) || Number(value) < 1) throw protocolError(`${label}格式无效。`);
  return Number(value);
}

function booleanValue(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw protocolError(`${label}格式无效。`);
  return value;
}

function protocolError(message: string): MobileApiError {
  return new MobileApiError({
    kind: "protocol",
    code: "ACCOUNT_RESPONSE_INVALID",
    message,
  });
}

function configurationError(code: string, message: string): MobileApiError {
  return new MobileApiError({ kind: "configuration", code, message });
}

function positiveVersion(value: number): number {
  if (!Number.isInteger(value) || value < 1) {
    throw configurationError("ACCOUNT_VERSION_INVALID", "账号版本无效，请重新读取账号后再试。");
  }
  return value;
}

function idempotencyKey(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!UUID_PATTERN.test(normalized)) {
    throw configurationError("ACCOUNT_IDEMPOTENCY_KEY_INVALID", "账号写入幂等键无效。");
  }
  return normalized;
}

function normalizedProfile(input: MobileAccountProfileUpdate): Readonly<Record<string, unknown>> {
  const displayName = input.displayName.trim();
  const bio = input.bio.trim();
  const avatarUrl = input.avatarUrl.trim();
  if (!displayName || displayName.length > 40) {
    throw configurationError("ACCOUNT_PROFILE_INVALID", "昵称不能为空且不能超过 40 个字符。");
  }
  if (bio.length > 160) {
    throw configurationError("ACCOUNT_PROFILE_INVALID", "个人简介不能超过 160 个字符。");
  }
  if (avatarUrl.length > 2_048) {
    throw configurationError("ACCOUNT_AVATAR_URL_INVALID", "头像地址不能超过 2048 个字符。");
  }
  if (avatarUrl) {
    try {
      const parsed = new URL(avatarUrl);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("unsafe avatar URL");
    } catch {
      throw configurationError("ACCOUNT_AVATAR_URL_INVALID", "头像必须使用安全的 HTTPS 地址。");
    }
  }
  return {
    expected_version: positiveVersion(input.expectedVersion),
    display_name: displayName,
    bio: bio || null,
    avatar_url: avatarUrl || null,
    idempotency_key: idempotencyKey(input.idempotencyKey),
  };
}

function normalizedPreferences(input: MobileAccountPreferencesUpdate): Readonly<Record<string, unknown>> {
  return {
    expected_version: positiveVersion(input.expectedVersion),
    auto_save_creations: input.autoSaveCreations,
    publish_public_by_default: input.publishPublicByDefault,
    personalized_recommendations: input.personalizedRecommendations,
    analytics_consent: input.analyticsConsent,
    discoverable_profile: input.discoverableProfile,
    idempotency_key: idempotencyKey(input.idempotencyKey),
  };
}

function requiredRequestId(response: MobileApiResponse<unknown>, operation: string): string {
  if (!response.requestId) {
    throw new MobileApiError({
      kind: "protocol",
      code: "ACCOUNT_MUTATION_REQUEST_ID_MISSING",
      message: `${operation}响应缺少可审计 Request ID，不能确认写入结果。`,
      status: response.status,
      traceId: response.traceId,
    });
  }
  return response.requestId;
}

function requiredIdempotencyReceipt(response: MobileApiResponse<unknown>, key: string, operation: string): boolean {
  const replayed = response.idempotencyReplayed;
  if (response.status !== 200 || response.idempotencyKey !== key || replayed === null) {
    throw new MobileApiError({
      kind: "protocol",
      code: "ACCOUNT_MUTATION_IDEMPOTENCY_RECEIPT_INVALID",
      message: `${operation}响应缺少可验证的幂等回执，不能确认写入结果。`,
      status: response.status,
      traceId: response.traceId,
      details: {
        expectedKey: key,
        receivedKey: response.idempotencyKey,
        replayed,
        expectedStatus: 200,
        receivedStatus: response.status,
      },
    });
  }
  return replayed;
}

function decodeProfile(value: unknown): MobileAccountProfile {
  const profile = record(value, "账号资料");
  const accountStatus = stringValue(profile.account_status, "账号状态");
  if (!(["active", "deletion_scheduled", "deletion_executing", "deleted"] as const).includes(accountStatus as MobileAccountProfile["accountStatus"])) {
    throw protocolError("账号状态格式无效。 ");
  }
  return {
    displayName: stringValue(profile.display_name, "账号昵称"),
    bio: nullableString(profile.bio, "个人简介"),
    avatarUrl: nullableString(profile.avatar_url, "头像地址"),
    version: positiveInteger(profile.version, "资料版本"),
    accountStatus: accountStatus as MobileAccountProfile["accountStatus"],
    updatedAt: nullableString(profile.updated_at, "资料更新时间"),
  };
}

function decodePreferences(value: unknown): MobileAccountPreferences {
  const preferences = record(value, "账号偏好");
  return {
    autoSaveCreations: booleanValue(preferences.auto_save_creations, "自动保存偏好"),
    publishPublicByDefault: booleanValue(preferences.publish_public_by_default, "默认公开偏好"),
    personalizedRecommendations: booleanValue(preferences.personalized_recommendations, "个性化推荐偏好"),
    analyticsConsent: booleanValue(preferences.analytics_consent, "统计授权偏好"),
    discoverableProfile: booleanValue(preferences.discoverable_profile, "主页发现偏好"),
    version: positiveInteger(preferences.version, "偏好版本"),
    updatedAt: nullableString(preferences.updated_at, "偏好更新时间"),
  };
}

function decodeAccountCenter(value: unknown): MobileAccountCenter {
  const center = record(value, "账号中心");
  const rights = decodeAccountRights(center.exports, center.deletion);
  const accountId = center.account_id === undefined ? null : stringValue(center.account_id, "账号 ID");
  if (accountId !== null && !UUID_PATTERN.test(accountId)) throw protocolError("账号 ID 格式无效。");
  return {
    accountId,
    profile: decodeProfile(center.profile),
    preferences: decodePreferences(center.preferences),
    exportCount: rights.exports.length,
    hasDeletionRequest: rights.deletion !== null,
    deletionRequestAvailable:center.capabilities===undefined?false:booleanValue(record(center.capabilities,"服务能力").deletion_request_available,"注销服务能力"),
    ...rights,
  };
}

type AccountMutationReceipt = {
  readonly kind: "profile" | "preferences";
  readonly key: string;
  readonly fingerprint: string;
  readonly value: MobileAccountProfile | MobileAccountPreferences;
  readonly requestId: string;
  readonly traceId: string | null;
  readonly replayed: boolean;
};

export function createAccountSessionRepository(
  client: MobileApiClient,
  options: { readonly signal?: AbortSignal } = {},
): MobileAccountSessionRepository {
  // The mounted write scope retains only its one acknowledged, unfinished operation.
  let receipt: AccountMutationReceipt | null = null;
  let flight: object | null = null;
  options.signal?.addEventListener("abort", () => { receipt = null; }, { once: true });
  function assertActive() {
    if (options.signal?.aborted) {
      throw new MobileApiError({ kind: "authentication", code: "ACCOUNT_SESSION_CHANGED", message: "账号保存所属的会话已结束，请重新验证账号。" });
    }
  }
  async function verify(): Promise<VerifiedMobileAccount> {
    assertActive();
    const response = await client.requestWithMetadata<unknown>("/api/account", { auth: "required", signal: options.signal });
    assertActive();
    if (response.status !== 200 || !response.requestId) {
      throw new MobileApiError({
        kind: "protocol",
        code: response.status === 200 ? "ACCOUNT_REQUEST_ID_MISSING" : "ACCOUNT_READ_METADATA_INVALID",
        message: "账号接口未返回可核对的 200 与 Request ID，未确认登录验证成功。",
        status: response.status,
        traceId: response.traceId,
      });
    }
    return {
      account: decodeAccountCenter(response.data),
      requestId: response.requestId,
      traceId: response.traceId,
    };
  }

  async function mutate(
    kind: AccountMutationReceipt["kind"],
    body: Readonly<Record<string, unknown>>,
    key: string,
    operation: string,
    send: () => Promise<{ readonly response: MobileApiResponse<unknown>; readonly value: AccountMutationReceipt["value"]; readonly replayed: boolean }>,
    selectVersion: (account: MobileAccountCenter) => number,
  ): Promise<VerifiedMobileAccountMutation> {
    assertActive();
    if (flight) throw configurationError("ACCOUNT_MUTATION_IN_PROGRESS", "上一项账号保存仍在确认中，请稍后再试。");
    const fingerprint = JSON.stringify(body);
    if (receipt && (receipt.kind !== kind || receipt.key !== key || receipt.fingerprint !== fingerprint)) {
      throw configurationError("ACCOUNT_MUTATION_RECOVERY_CONFLICT", "请先确认上一项账号保存结果，再发起新的修改。");
    }
    const ticket = {};
    flight = ticket;
    try {
      if (!receipt) {
        const { response, value, replayed } = await send();
        assertActive();
        const requestId = requiredRequestId(response, operation);
        receipt = Object.freeze({ kind, key, fingerprint, value: Object.freeze(value), requestId, traceId: response.traceId, replayed });
      }
      const acknowledged = receipt;
      let verified: VerifiedMobileAccount;
      try { verified = await verify(); }
      catch (cause) {
        // A read refusal cannot revoke an already validated mutation receipt.
        // Do not expose its 409 as a rejected PATCH to the editor's retry policy.
        if (cause instanceof MobileApiError && cause.kind === "server" && cause.status !== 401) {
          throw new MobileApiError({
            kind: "protocol", code: "ACCOUNT_MUTATION_AUTHORITY_UNCONFIRMED",
            message: "账号写入已收到回执，但当前账号状态尚未读回，请重试确认。",
            traceId: cause.traceId, requestId: cause.requestId, retryable: true,
            details: { mutationRequestId: acknowledged.requestId, readStatus: cause.status, readCode: cause.code }, cause,
          });
        }
        throw cause;
      }
      assertActive();
      if (selectVersion(verified.account) < acknowledged.value.version) {
        throw protocolError(`${operation}后的权威账号版本落后于写入响应。`);
      }
      if (receipt === acknowledged) receipt = null;
      return {
        ...verified,
        mutationRequestId: acknowledged.requestId,
        mutationTraceId: acknowledged.traceId,
        idempotencyKey: acknowledged.key,
        replayed: acknowledged.replayed,
      };
    } finally {
      if (flight === ticket) flight = null;
    }
  }

  return {
    verify,
    async updateProfile(input) {
      const body = normalizedProfile(input);
      const key = idempotencyKey(input.idempotencyKey);
      const expectedVersion = positiveVersion(input.expectedVersion);
      return mutate("profile", body, key, "资料写入", async () => {
        const response = await client.requestWithMetadata<unknown>("/api/account/profile", {
          method: "PATCH", auth: "required", idempotencyKey: key, body, signal: options.signal,
        });
        const replayed = requiredIdempotencyReceipt(response, key, "资料写入");
        const profile = decodeProfile(response.data);
        if (
          profile.version !== expectedVersion + 1
          || profile.displayName !== body.display_name
          || profile.bio !== body.bio
          || profile.avatarUrl !== body.avatar_url
        ) {
          throw protocolError("资料写入响应未绑定当前输入或递增后的版本。");
        }
        return { response, value: profile, replayed };
      }, (account) => account.profile.version);
    },
    async updatePreferences(input) {
      const body = normalizedPreferences(input);
      const key = idempotencyKey(input.idempotencyKey);
      const expectedVersion = positiveVersion(input.expectedVersion);
      return mutate("preferences", body, key, "偏好写入", async () => {
        const response = await client.requestWithMetadata<unknown>("/api/account/preferences", {
          method: "PATCH", auth: "required", idempotencyKey: key, body, signal: options.signal,
        });
        const replayed = requiredIdempotencyReceipt(response, key, "偏好写入");
        const preferences = decodePreferences(response.data);
        if (
          preferences.version !== expectedVersion + 1
          || preferences.autoSaveCreations !== body.auto_save_creations
          || preferences.publishPublicByDefault !== body.publish_public_by_default
          || preferences.personalizedRecommendations !== body.personalized_recommendations
          || preferences.analyticsConsent !== body.analytics_consent
          || preferences.discoverableProfile !== body.discoverable_profile
        ) {
          throw protocolError("偏好写入响应未绑定当前输入或递增后的版本。");
        }
        return { response, value: preferences, replayed };
      }, (account) => account.preferences.version);
    },
  };
}
