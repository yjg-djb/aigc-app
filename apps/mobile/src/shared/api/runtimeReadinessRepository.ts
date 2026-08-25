import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import type {
  RuntimeDependencySnapshot,
  RuntimeHealthSnapshot,
  RuntimeMode,
  RuntimeReadinessAssessment,
  RuntimeReadinessBlocker,
  RuntimeReadinessScope,
  RuntimeReadinessSnapshots,
} from "./runtimeReadinessTypes.ts";

type UnknownRecord = Record<string, unknown>;

export const MOBILE_EXPECTED_API_CONTRACT_VERSION = "2026-08-13-b13";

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
  return typeof value === "string" && value.trim() ? value.trim() : invalid(path);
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
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : invalid(path);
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
  };
}

export function decodeRuntimeDependency(value: unknown): RuntimeDependencySnapshot {
  const source = record(value, "readiness");
  return {
    ok: booleanValue(source.ok, "readiness.ok"),
    status: text(source.status, "readiness.status"),
    inFlightRequests: nonNegativeInteger(source.inFlightRequests, "readiness.inFlightRequests"),
    releaseSha: nullableText(source.releaseSha, "readiness.releaseSha"),
    schemaCompatible: nullableBoolean(source.schemaCompatible, "readiness.schemaCompatible"),
    workerReleaseCompatible: nullableBoolean(source.workerReleaseCompatible, "readiness.workerReleaseCompatible"),
  };
}

function blocker(code: RuntimeReadinessBlocker["code"], message: string): RuntimeReadinessBlocker {
  return { code, message };
}

export function assessRuntimeReadiness(
  snapshots: RuntimeReadinessSnapshots,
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
  if (!health.releaseSha || !readiness.releaseSha || health.releaseSha !== readiness.releaseSha) {
    blockers.push(blocker("RELEASE_SHA_MISSING", "API 与就绪探针缺少一致的发布版本标识。"));
  }
  if (readiness.schemaCompatible !== true) {
    blockers.push(blocker("SCHEMA_NOT_VERIFIED", "数据库 schema 版本尚未验证一致。"));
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
  return {
    async getSnapshots() {
      const [health, readiness] = await Promise.all([
        client.request<unknown>("/api/health", { auth: "none" }),
        client.request<unknown>("/api/health/ready", { auth: "none" }),
      ]);
      return {
        health: decodeRuntimeHealth(health),
        readiness: decodeRuntimeDependency(readiness),
      };
    },
  };
}
