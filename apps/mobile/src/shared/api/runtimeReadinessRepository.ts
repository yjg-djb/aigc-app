import type { MobileApiClient, MobileApiResponse } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { MOBILE_RUNTIME_COMPATIBILITY, MOBILE_SUPPORTED_DATABASE_SCHEMA_VERSIONS } from "./runtimeCompatibility.ts";
import type {
  RuntimeDependencySnapshot,
  RuntimeHealthSnapshot,
  RuntimeMode,
  RuntimeReadinessAssessment,
  RuntimeReadinessBlocker,
  RuntimeReadinessScope,
  RuntimeReadinessSnapshots,
  RuntimeProbeEvidence,
} from "./runtimeReadinessTypes.ts";

type UnknownRecord = Record<string, unknown>;

export const MOBILE_EXPECTED_API_CONTRACT_VERSION = MOBILE_RUNTIME_COMPATIBILITY.apiContractVersion;
const RELEASE_SHA = /^[a-f0-9]{40}$/u;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/u;

export interface RuntimeReadinessRepository {
  getSnapshots(): Promise<RuntimeReadinessSnapshots>;
}

function invalid(path: string): never {
  throw new MobileApiError({
    kind: "protocol",
    code: "INVALID_RUNTIME_READINESS_RESPONSE",
    message: "服务运行状态返回的数据格式无效。",
    details: { path },
  });
}

function record(value: unknown, path: string): UnknownRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord
    : invalid(path);
}

function booleanValue(value: unknown, path: string): boolean {
  return typeof value === "boolean" ? value : invalid(path);
}

function nullableBoolean(value: unknown, path: string): boolean | null {
  return value === null || value === undefined ? null : booleanValue(value, path);
}

function text(value: unknown, path: string): string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && value === value.trim() ? value : invalid(path);
}

function nullableText(value: unknown, path: string): string | null {
  return value === null || value === undefined ? null : text(value, path);
}

function runtimeMode(value: unknown): RuntimeMode {
  return typeof value === "string" && ["development", "demo", "staging", "production"].includes(value)
    ? value as RuntimeMode
    : invalid("health.runtimeMode");
}

function nonNegativeInteger(value: unknown, path: string): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid(path);
}

export function decodeRuntimeHealth(value: unknown): RuntimeHealthSnapshot {
  const source = record(value, "health");
  const configured = record(source.configured, "health.configured");
  return {
    ok: booleanValue(source.ok, "health.ok"),
    runtimeMode: runtimeMode(source.runtimeMode),
    configured: {
      postgres: booleanValue(configured.postgres, "health.configured.postgres"),
      identity: booleanValue(configured.identity, "health.configured.identity"),
      image: booleanValue(configured.image, "health.configured.image"),
    },
    apiContractVersion: text(source.apiContractVersion, "health.apiContractVersion"),
    releaseSha: nullableText(source.releaseSha, "health.releaseSha"),
    expectedSchemaVersion: nullableText(source.expectedSchemaVersion, "health.expectedSchemaVersion"),
  };
}

export function decodeRuntimeDependency(value: unknown): RuntimeDependencySnapshot {
  const source = record(value, "readiness");
  return {
    ok: booleanValue(source.ok, "readiness.ok"),
    status: text(source.status, "readiness.status"),
    inFlightRequests: nonNegativeInteger(source.inFlightRequests, "readiness.inFlightRequests"),
    releaseSha: nullableText(source.releaseSha, "readiness.releaseSha"),
    expectedSchemaVersion: nullableText(source.expectedSchemaVersion, "readiness.expectedSchemaVersion"),
    databaseSchemaVersion: nullableText(source.databaseSchemaVersion, "readiness.databaseSchemaVersion"),
    schemaCompatible: nullableBoolean(source.schemaCompatible, "readiness.schemaCompatible"),
    workerReleaseCompatible: nullableBoolean(source.workerReleaseCompatible, "readiness.workerReleaseCompatible"),
  };
}

function blocker(code: RuntimeReadinessBlocker["code"], message: string): RuntimeReadinessBlocker {
  return { code, message };
}

export function assessRuntimeReadiness(
  snapshots: Pick<RuntimeReadinessSnapshots, "health" | "readiness">,
  scope: RuntimeReadinessScope,
): RuntimeReadinessAssessment {
  const { health, readiness } = snapshots;
  const blockers: RuntimeReadinessBlocker[] = [];
  if (health.runtimeMode !== "staging" && health.runtimeMode !== "production") {
    blockers.push(blocker("RUNTIME_MODE_NOT_DEPLOYABLE", "服务必须运行在 staging 或 production 模式。"));
  }
  if (health.apiContractVersion !== MOBILE_EXPECTED_API_CONTRACT_VERSION) {
    blockers.push(blocker("API_CONTRACT_MISMATCH", "移动端与服务端 API 合同版本不一致。"));
  }
  if (!health.ok || !readiness.ok || readiness.status !== "ready") {
    blockers.push(blocker("RUNTIME_NOT_READY", "服务依赖尚未达到可接入状态。"));
  }
  if (!health.configured.postgres) {
    blockers.push(blocker("POSTGRES_NOT_CONFIGURED", "业务数据库尚未配置。"));
  }
  if (!health.releaseSha || !RELEASE_SHA.test(health.releaseSha) || health.releaseSha !== readiness.releaseSha) {
    blockers.push(blocker("RELEASE_SHA_MISSING", "API 与就绪探针缺少有效且一致的完整发布版本标识。"));
  }
  if (readiness.schemaCompatible !== true
    || !MOBILE_SUPPORTED_DATABASE_SCHEMA_VERSIONS.some(schema => schema === health.expectedSchemaVersion)
    || readiness.expectedSchemaVersion !== health.expectedSchemaVersion
    || readiness.databaseSchemaVersion !== health.expectedSchemaVersion) {
    blockers.push(blocker("SCHEMA_NOT_VERIFIED", "API、就绪探针与数据库 schema 未与移动端已审核目标一致。"));
  }
  if ((scope === "protected-core" || scope === "ai") && !health.configured.identity) {
    blockers.push(blocker("IDENTITY_NOT_CONFIGURED", "受保护接口所需身份服务尚未配置。"));
  }
  if (scope === "ai") {
    if (!health.configured.image) {
      blockers.push(blocker("IMAGE_PROVIDER_NOT_CONFIGURED", "真实图片生成 Provider 尚未配置。"));
    }
    if (readiness.workerReleaseCompatible !== true) {
      blockers.push(blocker("AI_WORKER_NOT_VERIFIED", "AI Worker 发布版本尚未验证一致。"));
    }
  }
  return blockers.length > 0 ? { status: "blocked", scope, blockers } : { status: "ready", scope };
}

export function createRuntimeReadinessRepository(client: MobileApiClient): RuntimeReadinessRepository {
  async function probe<T>(path: string, name: "health" | "readiness", decode: (value: unknown) => T): Promise<{ data: T; evidence: RuntimeProbeEvidence }> {
    let response: MobileApiResponse<unknown>;
    try {
      response = await client.requestWithMetadata<unknown>(path, { auth: "none" });
    } catch (cause) {
      if (!(cause instanceof MobileApiError)) throw cause;
      const errorDetails = cause.details !== null && typeof cause.details === "object" && !Array.isArray(cause.details)
        ? cause.details as UnknownRecord : {};
      const requestId = cause.requestId === undefined ? errorDetails.requestId : cause.requestId;
      throw new MobileApiError({ kind: cause.kind, code: cause.code, message: cause.message,
        status: cause.status, traceId: cause.traceId, requestId: typeof requestId === "string" && REQUEST_ID.test(requestId) ? requestId : null, retryable: cause.retryable,
        details: { probe: name, requestId: typeof requestId === "string" && REQUEST_ID.test(requestId) ? requestId : null }, cause });
    }
    const requestId = response.requestId;
    const safeRequestId = requestId && REQUEST_ID.test(requestId) ? requestId : null;
    const details = { probe: name, requestId: safeRequestId };
    if (response.status !== 200 || !safeRequestId) {
      throw new MobileApiError({ kind: "protocol", code: "INVALID_RUNTIME_READINESS_RESPONSE",
        message: "服务运行状态缺少有效的 HTTP 或请求证据。", status: response.status,
        traceId: response.traceId, details });
    }
    try {
      return { data: decode(response.data), evidence: { requestId: safeRequestId, traceId: response.traceId } };
    } catch (cause) {
      if (!(cause instanceof MobileApiError)) throw cause;
      throw new MobileApiError({ kind: cause.kind, code: cause.code, message: cause.message,
        status: response.status, traceId: response.traceId, details: { ...details, decoding: cause.details }, cause });
    }
  }
  return {
    async getSnapshots() {
      const [health, readiness] = await Promise.all([
        probe("/api/health", "health", decodeRuntimeHealth),
        probe("/api/health/ready", "readiness", decodeRuntimeDependency),
      ]);
      return {
        health: health.data,
        readiness: readiness.data,
        evidence: { health: health.evidence, readiness: readiness.evidence },
      };
    },
  };
}
