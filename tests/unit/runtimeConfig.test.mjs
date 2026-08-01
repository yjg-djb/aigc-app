import { describe, expect, it } from "vitest";

import {
  validateRuntimeConfiguration,
  validateRuntimeConfigurationEvidence,
} from "../../scripts/verify-runtime-config.mjs";

const now = Date.parse("2026-08-01T12:00:00.000Z");
const projectRef = "a".repeat(20);
const releaseSha = "b".repeat(40);
const schemaVersion = "20260801060925";
const supabaseSecret = "sb_secret_runtime_server_only_123456";
const providerSecret = "provider_runtime_server_only_123456";

function validMatrix() {
  return {
    environment: "production",
    projectRef,
    releaseSha,
    schemaVersion,
    dependencies: [
      { id: "payment-wechat", required: true, providerCode: "wechat-pay-v3" },
      { id: "payment-alipay", required: false, providerCode: "not-required-by-launch-scope" },
      { id: "smtp-auth", required: true, providerCode: "resend" },
      { id: "ai-provider", required: true, providerCode: "doubao" },
      { id: "alerting", required: true, providerCode: "pagerduty" },
      { id: "database-backup", required: true, providerCode: "supabase-pro" },
      { id: "storage-backup", required: true, providerCode: "encrypted-object-copy" },
      { id: "compliance", required: true, providerCode: "internal-legal-review" },
    ],
  };
}

function validEnv() {
  return new Map(Object.entries({
    APP_ENV: "production",
    NODE_ENV: "production",
    AI_WORKER_DEPLOYMENT_SCOPE: "production",
    ENABLE_PRESENTATION_DEMO: "false",
    APP_RELEASE_SHA: releaseSha,
    APP_SCHEMA_VERSION: schemaVersion,
    APP_ORIGIN: "https://app.ido.test",
    VITE_API_BASE_URL: "https://api.ido.test",
    SUPABASE_PROJECT_REF: projectRef,
    SUPABASE_URL: `https://${projectRef}.supabase.co`,
    VITE_SUPABASE_URL: `https://${projectRef}.supabase.co`,
    SUPABASE_SECRET_KEY: supabaseSecret,
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_runtime_browser_123456",
    IMAGE_AI_PROVIDER: "doubao",
    DOUBAO_API_KEY: providerSecret,
    DOUBAO_RESPONSES_ENDPOINT: "https://ark.cn-beijing.volces.com/api/v3/responses",
    DOUBAO_TEXT_MODEL: "doubao-text-production-v1",
    DOUBAO_IMAGE_ENDPOINT: "https://ark.cn-beijing.volces.com/api/v3/images/generations",
    DOUBAO_IMAGE_MODEL: "doubao-image-production-v1",
    DOUBAO_IMAGE_ESTIMATED_COST_MICROS: "12000",
    OPENAI_API_KEY: "",
    AI_COST_CURRENCY: "CNY",
    AI_CONTENT_SAFETY_MODE: "enforce",
    AI_DAILY_GENERATION_LIMIT: "20",
    AI_MAX_ACTIVE_GENERATIONS: "2",
    AI_STARTER_CREDITS: "120",
    AI_PRODUCT_GENERATION_CREDITS: "8",
    AI_SCENE_GENERATION_CREDITS: "6",
    PAYMENT_REFUND_PROVIDER: "wechat_pay",
    WECHAT_PAY_MERCHANT_ID: "merchant-123456",
    WECHAT_PAY_PRIVATE_KEY: "wechat-private-runtime-only",
    WECHAT_PAY_API_V3_KEY: "wechat-v3-runtime-only",
    ALIPAY_APP_ID: "",
    ALIPAY_PRIVATE_KEY: "",
    ALIPAY_PUBLIC_KEY: "",
    ALERT_DELIVERY_PROVIDER: "pagerduty",
    AI_QUEUE_ALERT_DEPTH: "10",
    AI_QUEUE_ALERT_AGE_MS: "300000",
    AI_FAILURE_ALERT_COUNT: "5",
    ALERT_EVALUATION_INTERVAL_MS: "60000",
    ALERT_DELIVERY_LEASE_MS: "120000",
    ALERT_DELIVERY_TIMEOUT_MS: "10000",
    ALERT_DELIVERY_RATE_LIMIT_PER_MINUTE: "30",
    AI_ASSET_BUCKET: "ai-private",
    PRODUCT_ASSET_BUCKET: "product-private",
    AI_ASSET_SIGNED_URL_TTL_SECONDS: "900",
  }));
}

const options = {
  now,
  expectedReleaseSha: releaseSha,
  expectedSchemaVersion: schemaVersion,
  contractSha256: "f".repeat(64),
  refundProviderResolver: () => ({ adapter_available: true, configured: true }),
  supportedAlertProviders: ["pagerduty"],
};

describe("runtime configuration contract", () => {
  it("accepts one complete production configuration without returning values", () => {
    const result = validateRuntimeConfiguration(validEnv(), validMatrix(), options);
    expect(result).toMatchObject({
      formatVersion: 1,
      recordedAt: "2026-08-01T12:00:00.000Z",
      contractSha256: "f".repeat(64),
      environment: "production",
      projectRef,
      releaseSha,
      schemaVersion,
      ok: true,
      errors: [],
      summary: {
        selectedPaymentIds: ["payment-wechat"],
        aiProvider: "doubao",
        alertProvider: "pagerduty",
        sensitiveValueCount: 0,
      },
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(supabaseSecret);
    expect(serialized).not.toContain(providerSecret);
    expect(serialized).not.toContain("wechat-private-runtime-only");
  });

  it("rejects placeholders, project drift and a server key exposed through VITE", () => {
    const env = validEnv();
    env.set("APP_ORIGIN", "https://app.ido.example");
    env.set("SUPABASE_PROJECT_REF", "c".repeat(20));
    env.set("VITE_INTERNAL_API_KEY", providerSecret);

    const result = validateRuntimeConfiguration(env, validMatrix(), options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "RUNTIME_APP_ORIGIN_INVALID",
      "RUNTIME_PROJECT_REF_INVALID",
      "RUNTIME_CLIENT_SECRET_EXPOSURE",
      "RUNTIME_PLACEHOLDER_PRESENT",
    ]));
    expect(JSON.stringify(result)).not.toContain(providerSecret);
  });

  it("fails closed against the currently unavailable payment and alert adapters", () => {
    const result = validateRuntimeConfiguration(validEnv(), validMatrix(), {
      ...options,
      refundProviderResolver: undefined,
      supportedAlertProviders: [],
    });
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "RUNTIME_PAYMENT_ADAPTER_NOT_READY",
      "RUNTIME_ALERT_ADAPTER_NOT_READY",
    ]));
  });

  it("rejects selecting both channels while the refund worker is single-provider", () => {
    const matrix = validMatrix();
    const alipay = matrix.dependencies.find(item => item.id === "payment-alipay");
    alipay.required = true;
    alipay.providerCode = "alipay-openapi";
    const env = validEnv();
    env.set("ALIPAY_APP_ID", "alipay-app-123");
    env.set("ALIPAY_PRIVATE_KEY", "alipay-private-runtime-only");
    env.set("ALIPAY_PUBLIC_KEY", "alipay-public-runtime-only");

    const result = validateRuntimeConfiguration(env, matrix, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toContain(
      "RUNTIME_PAYMENT_MULTI_PROVIDER_UNSUPPORTED",
    );
  });

  it("rejects stale release and schema bindings", () => {
    const matrix = validMatrix();
    matrix.releaseSha = "c".repeat(40);
    matrix.schemaVersion = "20260701000000";

    const result = validateRuntimeConfiguration(validEnv(), matrix, options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "RUNTIME_RELEASE_MISMATCH",
      "RUNTIME_SCHEMA_MISMATCH",
      "RUNTIME_RELEASE_SHA_INVALID",
      "RUNTIME_SCHEMA_VERSION_INVALID",
    ]));
  });

  it("rejects unsafe alert evaluation, lease, timeout and rate boundaries", () => {
    const env = validEnv();
    env.set("ALERT_EVALUATION_INTERVAL_MS", "1000");
    env.set("ALERT_DELIVERY_LEASE_MS", "30000");
    env.set("ALERT_DELIVERY_TIMEOUT_MS", "60000");
    env.set("ALERT_DELIVERY_RATE_LIMIT_PER_MINUTE", "0");

    const result = validateRuntimeConfiguration(env, validMatrix(), options);
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "RUNTIME_ALERT_EVALUATION_INTERVAL_INVALID",
      "RUNTIME_ALERT_TIMEOUT_INVALID",
      "RUNTIME_ALERT_RATE_LIMIT_INVALID",
    ]));
  });

  it("accepts a fresh runtime evidence artifact bound to the same matrix", () => {
    const matrix = validMatrix();
    const evidence = validateRuntimeConfiguration(validEnv(), matrix, options);
    expect(validateRuntimeConfigurationEvidence(evidence, matrix, {
      now,
      expectedEnvironment: "production",
      expectedProjectRef: projectRef,
      expectedReleaseSha: releaseSha,
      expectedSchemaVersion: schemaVersion,
      expectedContractSha256: "f".repeat(64),
    })).toEqual({ ok: true, errors: [] });
  });

  it("rejects a modified or sensitive runtime evidence artifact", () => {
    const matrix = validMatrix();
    const evidence = validateRuntimeConfiguration(validEnv(), matrix, options);
    evidence.summary.selectedPaymentIds = ["payment-alipay"];
    evidence.apiKey = "must-not-be-recorded";

    const result = validateRuntimeConfigurationEvidence(evidence, matrix, {
      now,
      expectedEnvironment: "production",
      expectedProjectRef: projectRef,
      expectedReleaseSha: releaseSha,
      expectedSchemaVersion: schemaVersion,
      expectedContractSha256: "f".repeat(64),
    });
    expect(result.ok).toBe(false);
    expect(result.errors.map(error => error.code)).toEqual(expect.arrayContaining([
      "RUNTIME_EVIDENCE_FIELDS_INVALID",
      "RUNTIME_EVIDENCE_PAYMENT_SCOPE_MISMATCH",
      "RUNTIME_EVIDENCE_SENSITIVE_MATERIAL_REJECTED",
    ]));
  });
});
