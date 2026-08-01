import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

import { positionalArgs } from "./lib/cli-args.mjs";
import {
  projectRefFromSupabaseUrl,
  readEnvFile,
} from "./lib/env-file.mjs";
import {
  EXTERNAL_DEPENDENCY_IDS,
} from "./verify-external-dependencies.mjs";
import {
  currentGitSha,
  latestLocalMigrationVersion,
} from "./release-evidence.mjs";
import { resolveRefundProviderState } from "../server/services/refund-provider.mjs";
import {
  SUPPORTED_ALERT_DELIVERY_PROVIDERS,
} from "../server/services/alert-delivery-adapters.mjs";
import { findSensitiveEvidence } from "./verify-policy-enforcement-evidence.mjs";

export {
  SUPPORTED_ALERT_DELIVERY_PROVIDERS,
} from "../server/services/alert-delivery-adapters.mjs";

const projectRoot = resolve(process.cwd());
const runtimeContractPath = fileURLToPath(import.meta.url);
const DAY_MS = 24 * 60 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const PLACEHOLDER_PATTERN = /(?:replace(?:-with)?|change-?me|placeholder|not-configured|\.example(?:\/|$)|^todo$|^tbd$)/iu;
const SENSITIVE_CLIENT_KEY_PATTERN = /(?:secret|private|password|service[_-]?role|signing|access[_-]?key|api[_-]?key)/iu;
const JWT_PATTERN = /^eyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}$/u;

const SERVER_SECRET_VARIABLES = Object.freeze([
  "SUPABASE_SECRET_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "DOUBAO_API_KEY",
  "OPENAI_API_KEY",
  "WECHAT_PAY_PRIVATE_KEY",
  "WECHAT_PAY_API_V3_KEY",
  "ALIPAY_PRIVATE_KEY",
  "ALIPAY_PUBLIC_KEY",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
]);

const PAYMENT_RUNTIME_DEFINITIONS = Object.freeze({
  "payment-wechat": Object.freeze({
    matrixProviderCode: "wechat-pay-v3",
    refundProviderCode: "wechat_pay",
    variables: Object.freeze([
      "WECHAT_PAY_MERCHANT_ID",
      "WECHAT_PAY_PRIVATE_KEY",
      "WECHAT_PAY_API_V3_KEY",
    ]),
  }),
  "payment-alipay": Object.freeze({
    matrixProviderCode: "alipay-openapi",
    refundProviderCode: "alipay",
    variables: Object.freeze([
      "ALIPAY_APP_ID",
      "ALIPAY_PRIVATE_KEY",
      "ALIPAY_PUBLIC_KEY",
    ]),
  }),
});

const RUNTIME_EVIDENCE_FIELDS = Object.freeze([
  "formatVersion",
  "recordedAt",
  "contractSha256",
  "environment",
  "projectRef",
  "releaseSha",
  "schemaVersion",
  "ok",
  "errors",
  "summary",
]);
const RUNTIME_SUMMARY_FIELDS = Object.freeze([
  "checkedVariableCount",
  "selectedPaymentIds",
  "aiProvider",
  "alertProvider",
  "sensitiveValueCount",
]);

export function runtimeContractSha256(path = runtimeContractPath) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function envValue(env, key) {
  if (env instanceof Map) return String(env.get(key) || "").trim();
  return String(env?.[key] || "").trim();
}

function envEntries(env) {
  return env instanceof Map ? [...env.entries()] : Object.entries(env || {});
}

function envObject(env) {
  return env instanceof Map ? Object.fromEntries(env.entries()) : { ...(env || {}) };
}

function isConfiguredValue(value) {
  return Boolean(value) && !PLACEHOLDER_PATTERN.test(value);
}

function positiveInteger(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0;
}

function validHttpsOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && !url.search
      && !url.hash
      && url.pathname === "/"
      && !["localhost", "127.0.0.1"].includes(url.hostname)
      && !url.hostname.endsWith(".example");
  } catch {
    return false;
  }
}

function validHttpsEndpoint(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && !url.hash
      && !PLACEHOLDER_PATTERN.test(value);
  } catch {
    return false;
  }
}

function dependencyMap(matrix) {
  return new Map(
    (Array.isArray(matrix?.dependencies) ? matrix.dependencies : [])
      .map(dependency => [dependency?.id, dependency]),
  );
}

function hasExactKeys(value, expectedKeys) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length === expectedKeys.length
    && expectedKeys.every(key => keys.includes(key));
}

function hasExactStringSet(values, expectedValues) {
  return Array.isArray(values)
    && values.length === expectedValues.length
    && new Set(values).size === expectedValues.length
    && expectedValues.every(value => values.includes(value));
}

export function validateRuntimeConfiguration(env, matrix, {
  now = Date.now(),
  expectedReleaseSha,
  expectedSchemaVersion,
  refundProviderResolver = resolveRefundProviderState,
  supportedAlertProviders = SUPPORTED_ALERT_DELIVERY_PROVIDERS,
  contractSha256 = runtimeContractSha256(),
} = {}) {
  const errors = [];
  const add = (condition, code, message) => {
    if (!condition) errors.push({ code, message });
  };
  const environment = matrix?.environment;
  const projectRef = matrix?.projectRef;
  const dependencies = dependencyMap(matrix);
  const environmentObject = envObject(env);

  add(
    ["staging", "production"].includes(environment),
    "RUNTIME_ENVIRONMENT_INVALID",
    "运行时配置只接受 staging 或 production 外部依赖矩阵",
  );
  add(
    matrix?.releaseSha === expectedReleaseSha,
    "RUNTIME_RELEASE_MISMATCH",
    "外部依赖矩阵未绑定当前待发布 Git 提交",
  );
  add(
    matrix?.schemaVersion === expectedSchemaVersion,
    "RUNTIME_SCHEMA_MISMATCH",
    "外部依赖矩阵未绑定本地最新迁移版本",
  );
  add(
    dependencies.size === EXTERNAL_DEPENDENCY_IDS.length
      && EXTERNAL_DEPENDENCY_IDS.every(id => dependencies.has(id)),
    "RUNTIME_DEPENDENCY_SET_INVALID",
    "运行时配置必须对应完整的 8 类外部依赖",
  );

  add(
    envValue(env, "APP_ENV") === environment,
    "RUNTIME_APP_ENV_MISMATCH",
    "APP_ENV 必须与目标发布环境一致",
  );
  add(
    envValue(env, "NODE_ENV") === "production",
    "RUNTIME_NODE_ENV_INVALID",
    "预发布和生产必须运行 NODE_ENV=production",
  );
  add(
    envValue(env, "AI_WORKER_DEPLOYMENT_SCOPE") === environment,
    "RUNTIME_WORKER_SCOPE_MISMATCH",
    "AI Worker 领取范围必须与目标发布环境一致",
  );
  add(
    envValue(env, "ENABLE_PRESENTATION_DEMO") === "false",
    "RUNTIME_DEMO_NOT_DISABLED",
    "预发布和生产必须显式关闭演示模式",
  );
  add(
    envValue(env, "APP_RELEASE_SHA") === matrix?.releaseSha
      && /^[a-f0-9]{40}$/u.test(envValue(env, "APP_RELEASE_SHA")),
    "RUNTIME_RELEASE_SHA_INVALID",
    "APP_RELEASE_SHA 必须等于外部依赖矩阵中的完整 Git SHA",
  );
  add(
    envValue(env, "APP_SCHEMA_VERSION") === matrix?.schemaVersion
      && envValue(env, "APP_SCHEMA_VERSION") === expectedSchemaVersion,
    "RUNTIME_SCHEMA_VERSION_INVALID",
    "APP_SCHEMA_VERSION 必须等于矩阵和本地最新迁移版本",
  );
  add(
    validHttpsOrigin(envValue(env, "APP_ORIGIN")),
    "RUNTIME_APP_ORIGIN_INVALID",
    "APP_ORIGIN 必须是无凭据、查询参数和占位域名的 HTTPS Origin",
  );
  const apiBaseUrl = envValue(env, "VITE_API_BASE_URL");
  add(
    !apiBaseUrl || validHttpsOrigin(apiBaseUrl),
    "RUNTIME_PUBLIC_API_ORIGIN_INVALID",
    "VITE_API_BASE_URL 只能留空或使用无凭据的 HTTPS Origin",
  );

  const configuredProjectRef = envValue(env, "SUPABASE_PROJECT_REF");
  const serverProjectRef = projectRefFromSupabaseUrl(envValue(env, "SUPABASE_URL"));
  const clientProjectRef = projectRefFromSupabaseUrl(envValue(env, "VITE_SUPABASE_URL"));
  add(
    /^[a-z0-9]{20}$/u.test(configuredProjectRef)
      && configuredProjectRef === projectRef,
    "RUNTIME_PROJECT_REF_INVALID",
    "SUPABASE_PROJECT_REF 必须等于外部依赖矩阵项目",
  );
  add(
    serverProjectRef === projectRef
      && clientProjectRef === projectRef
      && envValue(env, "SUPABASE_URL") === envValue(env, "VITE_SUPABASE_URL"),
    "RUNTIME_SUPABASE_URL_MISMATCH",
    "服务端与浏览器 Supabase URL 必须属于同一目标项目",
  );
  const supabaseSecret = envValue(env, "SUPABASE_SECRET_KEY");
  const publishableKey = envValue(env, "VITE_SUPABASE_PUBLISHABLE_KEY");
  add(
    supabaseSecret.startsWith("sb_secret_") && isConfiguredValue(supabaseSecret),
    "RUNTIME_SUPABASE_SECRET_INVALID",
    "服务端必须使用非占位的现代 Supabase Secret Key",
  );
  add(
    !envValue(env, "SUPABASE_SERVICE_ROLE_KEY"),
    "RUNTIME_LEGACY_SERVICE_ROLE_PRESENT",
    "目标环境不得继续配置旧 SUPABASE_SERVICE_ROLE_KEY",
  );
  add(
    publishableKey.startsWith("sb_publishable_")
      && isConfiguredValue(publishableKey)
      && publishableKey !== supabaseSecret,
    "RUNTIME_PUBLISHABLE_KEY_INVALID",
    "浏览器必须使用独立的现代 Supabase Publishable Key",
  );

  const serverSecretValues = SERVER_SECRET_VARIABLES
    .map(name => envValue(env, name))
    .filter(Boolean);
  const unsafeClientVariables = envEntries(env).filter(([name, rawValue]) => {
    if (!String(name).startsWith("VITE_")) return false;
    const value = String(rawValue || "").trim();
    return SENSITIVE_CLIENT_KEY_PATTERN.test(name)
      || value.startsWith("sb_secret_")
      || JWT_PATTERN.test(value)
      || (Boolean(value) && serverSecretValues.includes(value));
  });
  add(
    unsafeClientVariables.length === 0,
    "RUNTIME_CLIENT_SECRET_EXPOSURE",
    "发现服务端凭据或疑似敏感变量进入 VITE_ 浏览器配置",
  );

  const placeholderVariables = envEntries(env).filter(([, rawValue]) => {
    const value = String(rawValue || "").trim();
    return Boolean(value) && PLACEHOLDER_PATTERN.test(value);
  });
  add(
    placeholderVariables.length === 0,
    "RUNTIME_PLACEHOLDER_PRESENT",
    "目标环境仍包含 replace、example、todo 等占位配置",
  );

  const aiProvider = dependencies.get("ai-provider")?.providerCode;
  add(
    ["doubao", "openai"].includes(aiProvider)
      && envValue(env, "IMAGE_AI_PROVIDER") === aiProvider,
    "RUNTIME_AI_PROVIDER_MISMATCH",
    "IMAGE_AI_PROVIDER 必须与外部依赖矩阵选择一致",
  );
  add(
    isConfiguredValue(envValue(env, "DOUBAO_API_KEY"))
      && validHttpsEndpoint(envValue(env, "DOUBAO_RESPONSES_ENDPOINT"))
      && isConfiguredValue(envValue(env, "DOUBAO_TEXT_MODEL")),
    "RUNTIME_AI_TEXT_PROVIDER_MISSING",
    "当前文本生成链路必须成套配置豆包凭据、HTTPS 端点和模型",
  );
  if (aiProvider === "doubao") {
    add(
      validHttpsEndpoint(envValue(env, "DOUBAO_IMAGE_ENDPOINT"))
        && isConfiguredValue(envValue(env, "DOUBAO_IMAGE_MODEL"))
        && positiveInteger(envValue(env, "DOUBAO_IMAGE_ESTIMATED_COST_MICROS")),
      "RUNTIME_DOUBAO_IMAGE_CONFIG_INVALID",
      "豆包图片端点、模型和非零成本版本必须成套配置",
    );
  }
  if (aiProvider === "openai") {
    add(
      isConfiguredValue(envValue(env, "OPENAI_API_KEY"))
        && isConfiguredValue(envValue(env, "OPENAI_IMAGE_MODEL"))
        && positiveInteger(envValue(env, "OPENAI_IMAGE_ESTIMATED_COST_MICROS")),
      "RUNTIME_OPENAI_IMAGE_CONFIG_INVALID",
      "OpenAI 图片凭据、模型和非零成本版本必须成套配置",
    );
  }
  add(
    /^[A-Z]{3}$/u.test(envValue(env, "AI_COST_CURRENCY")),
    "RUNTIME_AI_CURRENCY_INVALID",
    "AI_COST_CURRENCY 必须使用 3 位大写币种代码",
  );
  add(
    envValue(env, "AI_CONTENT_SAFETY_MODE") === "enforce",
    "RUNTIME_AI_SAFETY_NOT_ENFORCED",
    "预发布和生产必须启用 AI_CONTENT_SAFETY_MODE=enforce",
  );
  for (const name of [
    "AI_DAILY_GENERATION_LIMIT",
    "AI_MAX_ACTIVE_GENERATIONS",
    "AI_STARTER_CREDITS",
    "AI_PRODUCT_GENERATION_CREDITS",
    "AI_SCENE_GENERATION_CREDITS",
  ]) {
    add(
      positiveInteger(envValue(env, name)),
      "RUNTIME_AI_LIMIT_INVALID",
      `${name} 必须是已确认的正整数`,
    );
  }

  const selectedPayments = Object.entries(PAYMENT_RUNTIME_DEFINITIONS)
    .filter(([id]) => dependencies.get(id)?.required === true);
  add(
    selectedPayments.length >= 1,
    "RUNTIME_PAYMENT_CHANNEL_MISSING",
    "运行时至少必须选择一个支付渠道",
  );
  add(
    selectedPayments.length <= 1,
    "RUNTIME_PAYMENT_MULTI_PROVIDER_UNSUPPORTED",
    "当前退款 Worker 仅支持单一活动渠道，不能把微信和支付宝同时标记为已接通",
  );
  for (const [id, definition] of Object.entries(PAYMENT_RUNTIME_DEFINITIONS)) {
    const dependency = dependencies.get(id);
    if (dependency?.required === true) {
      add(
        dependency?.providerCode === definition.matrixProviderCode,
        "RUNTIME_PAYMENT_PROVIDER_CODE_INVALID",
        `${id} 必须使用固定供应商代码 ${definition.matrixProviderCode}`,
      );
      add(
        envValue(env, "PAYMENT_REFUND_PROVIDER") === definition.refundProviderCode,
        "RUNTIME_REFUND_PROVIDER_MISMATCH",
        `PAYMENT_REFUND_PROVIDER 未指向 ${id} 对应渠道`,
      );
      add(
        definition.variables.every(name => isConfiguredValue(envValue(env, name))),
        "RUNTIME_PAYMENT_CREDENTIAL_SET_INCOMPLETE",
        `${id} 的服务端凭据集合不完整或仍含占位值`,
      );
      const providerState = refundProviderResolver({
        ...environmentObject,
        PAYMENT_REFUND_PROVIDER: definition.refundProviderCode,
      });
      add(
        providerState?.adapter_available === true && providerState?.configured === true,
        "RUNTIME_PAYMENT_ADAPTER_NOT_READY",
        `${id} 的代码适配器、退款 API 或 Webhook 验签尚未就绪`,
      );
    } else if (dependency?.required === false) {
      add(
        definition.variables.every(name => !envValue(env, name)),
        "RUNTIME_UNUSED_PAYMENT_CREDENTIAL_PRESENT",
        `${id} 已排除上线范围，不应在目标环境保留未使用凭据`,
      );
    }
  }

  const alertProvider = dependencies.get("alerting")?.providerCode;
  add(
    isConfiguredValue(alertProvider)
      && envValue(env, "ALERT_DELIVERY_PROVIDER") === alertProvider,
    "RUNTIME_ALERT_PROVIDER_MISMATCH",
    "ALERT_DELIVERY_PROVIDER 必须与外部依赖矩阵一致",
  );
  add(
    supportedAlertProviders.includes(alertProvider),
    "RUNTIME_ALERT_ADAPTER_NOT_READY",
    "当前代码尚无与矩阵匹配的外部告警投递适配器",
  );
  for (const name of [
    "AI_QUEUE_ALERT_DEPTH",
    "AI_QUEUE_ALERT_AGE_MS",
    "AI_FAILURE_ALERT_COUNT",
  ]) {
    add(
      positiveInteger(envValue(env, name)),
      "RUNTIME_ALERT_THRESHOLD_INVALID",
      `${name} 必须是明确的正整数`,
    );
  }
  const alertEvaluationIntervalMs = Number(
    envValue(env, "ALERT_EVALUATION_INTERVAL_MS"),
  );
  const alertDeliveryLeaseMs = Number(
    envValue(env, "ALERT_DELIVERY_LEASE_MS"),
  );
  const alertDeliveryTimeoutMs = Number(
    envValue(env, "ALERT_DELIVERY_TIMEOUT_MS"),
  );
  const alertRateLimit = Number(
    envValue(env, "ALERT_DELIVERY_RATE_LIMIT_PER_MINUTE"),
  );
  add(
    Number.isInteger(alertEvaluationIntervalMs)
      && alertEvaluationIntervalMs >= 30000
      && alertEvaluationIntervalMs <= 300000,
    "RUNTIME_ALERT_EVALUATION_INTERVAL_INVALID",
    "ALERT_EVALUATION_INTERVAL_MS 必须在 30000–300000 毫秒之间",
  );
  add(
    Number.isInteger(alertDeliveryLeaseMs)
      && alertDeliveryLeaseMs >= 30000
      && alertDeliveryLeaseMs <= 900000,
    "RUNTIME_ALERT_LEASE_INVALID",
    "ALERT_DELIVERY_LEASE_MS 必须在 30000–900000 毫秒之间",
  );
  add(
    Number.isInteger(alertDeliveryTimeoutMs)
      && alertDeliveryTimeoutMs >= 1000
      && alertDeliveryTimeoutMs <= 60000
      && alertDeliveryTimeoutMs < alertDeliveryLeaseMs,
    "RUNTIME_ALERT_TIMEOUT_INVALID",
    "告警投递超时必须在 1000–60000 毫秒之间且小于任务租约",
  );
  add(
    Number.isInteger(alertRateLimit)
      && alertRateLimit >= 1
      && alertRateLimit <= 1000,
    "RUNTIME_ALERT_RATE_LIMIT_INVALID",
    "ALERT_DELIVERY_RATE_LIMIT_PER_MINUTE 必须在 1–1000 之间",
  );

  const aiBucket = envValue(env, "AI_ASSET_BUCKET");
  const productBucket = envValue(env, "PRODUCT_ASSET_BUCKET");
  add(
    isConfiguredValue(aiBucket)
      && isConfiguredValue(productBucket)
      && aiBucket !== productBucket,
    "RUNTIME_STORAGE_BUCKETS_INVALID",
    "AI 与商品私有素材桶必须分别声明且不能复用同一名称",
  );
  const signedUrlTtl = Number(envValue(env, "AI_ASSET_SIGNED_URL_TTL_SECONDS"));
  add(
    Number.isInteger(signedUrlTtl) && signedUrlTtl >= 60 && signedUrlTtl <= 3600,
    "RUNTIME_SIGNED_URL_TTL_INVALID",
    "AI 私有素材签名 URL 有效期必须在 60–3600 秒之间",
  );

  const checkedVariableCount = new Set([
    ...SERVER_SECRET_VARIABLES,
    ...envEntries(env).map(([name]) => String(name)),
  ]).size;
  return {
    formatVersion: 1,
    recordedAt: new Date(now).toISOString(),
    contractSha256,
    environment: environment || null,
    projectRef: projectRef || null,
    releaseSha: matrix?.releaseSha || null,
    schemaVersion: matrix?.schemaVersion || null,
    ok: errors.length === 0,
    errors,
    summary: {
      checkedVariableCount,
      selectedPaymentIds: selectedPayments.map(([id]) => id),
      aiProvider: aiProvider || null,
      alertProvider: alertProvider || null,
      sensitiveValueCount: 0,
    },
  };
}

export function validateRuntimeConfigurationEvidence(evidence, matrix, {
  now = Date.now(),
  expectedEnvironment,
  expectedProjectRef,
  expectedReleaseSha,
  expectedSchemaVersion,
  expectedContractSha256 = runtimeContractSha256(),
} = {}) {
  const errors = [];
  const add = (condition, code, message) => {
    if (!condition) errors.push({ code, message });
  };
  const dependencies = dependencyMap(matrix);
  const recordedAt = Date.parse(evidence?.recordedAt || "");
  const expectedPaymentIds = Object.keys(PAYMENT_RUNTIME_DEFINITIONS)
    .filter(id => dependencies.get(id)?.required === true);

  add(
    hasExactKeys(evidence, RUNTIME_EVIDENCE_FIELDS),
    "RUNTIME_EVIDENCE_FIELDS_INVALID",
    "运行时配置证据包含缺失或未声明的顶层字段",
  );
  add(
    evidence?.formatVersion === 1,
    "RUNTIME_EVIDENCE_FORMAT_INVALID",
    "运行时配置证据 formatVersion 必须为 1",
  );
  add(
    Number.isFinite(recordedAt)
      && recordedAt <= now + FUTURE_TOLERANCE_MS
      && now - recordedAt <= DAY_MS,
    "RUNTIME_EVIDENCE_EXPIRED",
    "运行时配置证据必须在 24 小时内重新生成",
  );
  add(
    /^[a-f0-9]{64}$/u.test(evidence?.contractSha256 || "")
      && evidence?.contractSha256 === expectedContractSha256,
    "RUNTIME_CONTRACT_HASH_MISMATCH",
    "运行时配置证据未绑定当前验证器合同 SHA-256",
  );
  add(
    evidence?.environment === expectedEnvironment
      && evidence?.environment === matrix?.environment,
    "RUNTIME_EVIDENCE_ENVIRONMENT_MISMATCH",
    "运行时配置证据与发布目标环境不一致",
  );
  add(
    evidence?.projectRef === expectedProjectRef
      && evidence?.projectRef === matrix?.projectRef,
    "RUNTIME_EVIDENCE_PROJECT_MISMATCH",
    "运行时配置证据与发布目标项目不一致",
  );
  add(
    evidence?.releaseSha === expectedReleaseSha
      && evidence?.releaseSha === matrix?.releaseSha,
    "RUNTIME_EVIDENCE_RELEASE_MISMATCH",
    "运行时配置证据与待发布 Git 提交不一致",
  );
  add(
    evidence?.schemaVersion === expectedSchemaVersion
      && evidence?.schemaVersion === matrix?.schemaVersion,
    "RUNTIME_EVIDENCE_SCHEMA_MISMATCH",
    "运行时配置证据与待发布 schema 不一致",
  );
  add(
    evidence?.ok === true
      && Array.isArray(evidence?.errors)
      && evidence.errors.length === 0,
    "RUNTIME_EVIDENCE_NOT_PASSED",
    "运行时配置验证结果必须为 ok: true 且没有错误",
  );
  add(
    hasExactKeys(evidence?.summary, RUNTIME_SUMMARY_FIELDS),
    "RUNTIME_EVIDENCE_SUMMARY_FIELDS_INVALID",
    "运行时配置证据摘要包含缺失或未声明字段",
  );
  add(
    Number.isInteger(evidence?.summary?.checkedVariableCount)
      && evidence.summary.checkedVariableCount > 0,
    "RUNTIME_EVIDENCE_VARIABLE_COUNT_INVALID",
    "运行时配置证据必须记录正整数检查变量数量",
  );
  add(
    evidence?.summary?.sensitiveValueCount === 0,
    "RUNTIME_EVIDENCE_SENSITIVE_COUNT_INVALID",
    "运行时配置证据不得包含或返回敏感值",
  );
  add(
    hasExactStringSet(evidence?.summary?.selectedPaymentIds, expectedPaymentIds),
    "RUNTIME_EVIDENCE_PAYMENT_SCOPE_MISMATCH",
    "运行时配置证据中的支付渠道与外部依赖矩阵不一致",
  );
  add(
    evidence?.summary?.aiProvider === dependencies.get("ai-provider")?.providerCode,
    "RUNTIME_EVIDENCE_AI_PROVIDER_MISMATCH",
    "运行时配置证据中的 AI 供应商与外部依赖矩阵不一致",
  );
  add(
    evidence?.summary?.alertProvider === dependencies.get("alerting")?.providerCode,
    "RUNTIME_EVIDENCE_ALERT_PROVIDER_MISMATCH",
    "运行时配置证据中的告警供应商与外部依赖矩阵不一致",
  );

  const sensitivePath = findSensitiveEvidence(evidence, "runtimeConfiguration");
  add(
    sensitivePath === null,
    "RUNTIME_EVIDENCE_SENSITIVE_MATERIAL_REJECTED",
    sensitivePath
      ? `运行时配置证据包含禁止保存的敏感材料：${sensitivePath}`
      : "运行时配置证据不得包含密钥、连接串或原始业务内容",
  );

  return { ok: errors.length === 0, errors };
}

function isMainModule() {
  return process.argv[1]
    && resolve(process.argv[1]) === resolve(projectRoot, "scripts", "verify-runtime-config.mjs");
}

if (isMainModule()) {
  const [envPathArgument, matrixPathArgument] = positionalArgs();
  if (!envPathArgument || !matrixPathArgument) {
    console.error("用法：pnpm run verify:runtime-config -- <目标环境文件> <外部依赖矩阵 JSON>");
    process.exitCode = 1;
  } else {
    try {
      const env = readEnvFile(resolve(envPathArgument));
      const matrix = JSON.parse(readFileSync(resolve(matrixPathArgument), "utf8"));
      const result = validateRuntimeConfiguration(env, matrix, {
        expectedReleaseSha: currentGitSha(),
        expectedSchemaVersion: latestLocalMigrationVersion(),
      });
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) process.exitCode = 1;
    } catch (error) {
      console.error(JSON.stringify({
        formatVersion: 1,
        ok: false,
        errors: [{
          code: "RUNTIME_CONFIG_READ_FAILED",
          message: error instanceof Error ? error.message : String(error),
        }],
      }, null, 2));
      process.exitCode = 1;
    }
  }
}
