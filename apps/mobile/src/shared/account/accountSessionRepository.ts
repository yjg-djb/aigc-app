import { MobileApiError } from "../../platform/network/apiError.ts";
import type { MobileApiClient, MobileApiResponse } from "../../platform/network/apiClient.ts";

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
  readonly profile: MobileAccountProfile;
  readonly preferences: MobileAccountPreferences;
  readonly exportCount: number;
  readonly hasDeletionRequest: boolean;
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
  if (!Array.isArray(center.exports)) throw protocolError("账号导出列表格式无效。 ");
  for (const [index, exportValue] of center.exports.entries()) {
    const exportRecord = record(exportValue, `账号导出记录 ${index + 1}`);
    stringValue(exportRecord.id, "导出标识");
    const exportStatus = stringValue(exportRecord.status, "导出状态");
    if (!(["pending", "processing", "ready", "failed", "cancelled", "expired"] as const).includes(exportStatus as "pending")) {
      throw protocolError("账号导出状态格式无效。 ");
    }
    if (exportRecord.format !== "json") throw protocolError("账号导出格式无效。 ");
    stringValue(exportRecord.requested_at, "导出申请时间");
    nullableString(exportRecord.completed_at, "导出完成时间");
    nullableString(exportRecord.expires_at, "导出过期时间");
    if (exportRecord.size_bytes !== null && (!Number.isInteger(exportRecord.size_bytes) || Number(exportRecord.size_bytes) < 0)) {
      throw protocolError("账号导出文件大小格式无效。 ");
    }
    nullableString(exportRecord.error_code, "导出错误码");
  }
  if (center.deletion !== null) {
    const deletion = record(center.deletion, "账号注销申请");
    stringValue(deletion.id, "注销申请标识");
    const deletionStatus = stringValue(deletion.status, "注销申请状态");
    if (!(["scheduled", "executing", "cancelled", "completed", "failed"] as const).includes(deletionStatus as "scheduled")) {
      throw protocolError("账号注销申请状态格式无效。 ");
    }
    positiveInteger(deletion.version, "注销申请版本");
    stringValue(deletion.requested_at, "注销申请时间");
    stringValue(deletion.scheduled_for, "计划注销时间");
    nullableString(deletion.cancelled_at, "注销取消时间");
  }
  return {
    profile: decodeProfile(center.profile),
    preferences: decodePreferences(center.preferences),
    exportCount: center.exports.length,
    hasDeletionRequest: center.deletion !== null,
  };
}

export function createAccountSessionRepository(client: MobileApiClient): MobileAccountSessionRepository {
  async function verify(): Promise<VerifiedMobileAccount> {
    const response = await client.requestWithMetadata<unknown>("/api/account", { auth: "required" });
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

  async function authoritativeResult(
    response: MobileApiResponse<unknown>,
    operation: string,
    mutationVersion: number,
    selectVersion: (account: MobileAccountCenter) => number,
    key: string,
    replayed: boolean,
  ): Promise<VerifiedMobileAccountMutation> {
    const mutationRequestId = requiredRequestId(response, operation);
    const verified = await verify();
    if (selectVersion(verified.account) < mutationVersion) {
      throw protocolError(`${operation}后的权威账号版本落后于写入响应。`);
    }
    return {
      ...verified,
      mutationRequestId,
      mutationTraceId: response.traceId,
      idempotencyKey: key,
      replayed,
    };
  }

  return {
    verify,
    async updateProfile(input) {
      const body = normalizedProfile(input);
      const key = idempotencyKey(input.idempotencyKey);
      const response = await client.requestWithMetadata<unknown>("/api/account/profile", {
        method: "PATCH",
        auth: "required",
        idempotencyKey: key,
        body,
      });
      const replayed = requiredIdempotencyReceipt(response, key, "资料写入");
      const profile = decodeProfile(response.data);
      if (
        profile.version !== input.expectedVersion + 1
        || profile.displayName !== body.display_name
        || profile.bio !== body.bio
        || profile.avatarUrl !== body.avatar_url
      ) {
        throw protocolError("资料写入响应未绑定当前输入或递增后的版本。");
      }
      return authoritativeResult(response, "资料写入", profile.version, (account) => account.profile.version, key, replayed);
    },
    async updatePreferences(input) {
      const body = normalizedPreferences(input);
      const key = idempotencyKey(input.idempotencyKey);
      const response = await client.requestWithMetadata<unknown>("/api/account/preferences", {
        method: "PATCH",
        auth: "required",
        idempotencyKey: key,
        body,
      });
      const replayed = requiredIdempotencyReceipt(response, key, "偏好写入");
      const preferences = decodePreferences(response.data);
      if (
        preferences.version !== input.expectedVersion + 1
        || preferences.autoSaveCreations !== body.auto_save_creations
        || preferences.publishPublicByDefault !== body.publish_public_by_default
        || preferences.personalizedRecommendations !== body.personalized_recommendations
        || preferences.analyticsConsent !== body.analytics_consent
        || preferences.discoverableProfile !== body.discoverable_profile
      ) {
        throw protocolError("偏好写入响应未绑定当前输入或递增后的版本。");
      }
      return authoritativeResult(response, "偏好写入", preferences.version, (account) => account.preferences.version, key, replayed);
    },
  };
}
