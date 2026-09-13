import { safetyError, safetyHash } from "../context/agent-safety-review.ts";

export function loadTencentSafetyConfiguration(environment: Readonly<Record<string, string | undefined>>) {
  const text = (key: string) => { const value = environment[key]; if (!value || value !== value.trim()) throw safetyError("AI_SAFETY_CONFIGURATION_REQUIRED", 500); return value; };
  const identifier = (key: string) => { const value = text(key); if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value)) throw safetyError("AI_SAFETY_CONFIGURATION_REQUIRED", 500); return value; };
  const integer = (key: string, min: number, max: number) => { const value = text(key); if (!/^[1-9][0-9]*$/u.test(value) || Number(value) < min || Number(value) > max) throw safetyError("AI_SAFETY_CONFIGURATION_REQUIRED", 500); return Number(value); };
  if (text("AGENT_APP_REVIEW_MODE") !== "tencent-ims") throw safetyError("AI_SAFETY_CONFIGURATION_REQUIRED", 500);
  const secretId = identifier("AGENT_APP_REVIEW_SECRET_ID"), secretKey = text("AGENT_APP_REVIEW_SECRET_KEY");
  const sessionToken = environment.AGENT_APP_REVIEW_SESSION_TOKEN === undefined ? undefined : text("AGENT_APP_REVIEW_SESSION_TOKEN");
  if (!/^[\x21-\x7e]{16,256}$/u.test(secretKey) || (sessionToken !== undefined && !/^[\x21-\x7e]{1,4096}$/u.test(sessionToken))) throw safetyError("AI_SAFETY_CONFIGURATION_REQUIRED", 500);
  const region = text("AGENT_APP_REVIEW_REGION"), bizType = identifier("AGENT_APP_REVIEW_BIZ_TYPE"), policyVersion = identifier("AGENT_APP_REVIEW_POLICY_VERSION"), approvalRef = identifier("AGENT_APP_REVIEW_APPROVAL_REF");
  if (region !== "ap-guangzhou" || !/^[A-Za-z0-9_]{3,32}$/u.test(bizType)) throw safetyError("AI_SAFETY_CONFIGURATION_REQUIRED", 500);
  const acceptanceId = text("AGENT_APP_REVIEW_ACCEPTANCE_ID"); if (!/^[a-f0-9]{64}$/u.test(acceptanceId)) throw safetyError("AI_SAFETY_CONFIGURATION_REQUIRED", 500);
  const scopeHash = safetyHash(JSON.stringify({ provider: "tencent-ims", version: "2020-12-29", secretId, region, bizType, policyVersion, approvalRef }));
  return Object.freeze({ provider: "tencent-ims" as const, secretId, secretKey, sessionToken, region, bizType, policyVersion, approvalRef, scopeHash, acceptanceId,
    timeoutMs: integer("AGENT_APP_REVIEW_TIMEOUT_MS", 1000, 30000), maxCalls: integer("AGENT_APP_REVIEW_MAX_CALLS", 1, 10000) });
}

export function loadAgentSafetyConfiguration(environment: Readonly<Record<string, string | undefined>>) {
  if (environment.AGENT_APP_REVIEW_MODE !== "aliyun-green") return loadTencentSafetyConfiguration(environment);
  const invalid = () => safetyError("AI_SAFETY_CONFIGURATION_REQUIRED", 500);
  const text = (name: string, pattern: RegExp) => { const value = environment[name]; if (!value || !pattern.test(value)) throw invalid(); return value; };
  if (environment.AGENT_APP_REVIEW_BIZ_TYPE !== undefined || environment.AGENT_APP_REVIEW_REGION !== "cn-shenzhen" || environment.AGENT_APP_REVIEW_SERVICE !== "baselineCheck" ||
    environment.AGENT_APP_REVIEW_POLICY_VERSION !== "ali-green-baseline-none-v1") throw invalid();
  const accessKeyId = text("AGENT_APP_REVIEW_SECRET_ID", /^[A-Za-z0-9]{8,128}$/u), secretAccessKey = text("AGENT_APP_REVIEW_SECRET_KEY", /^[\x21-\x7e]{16,256}$/u);
  const sessionToken = environment.AGENT_APP_REVIEW_SESSION_TOKEN === undefined ? undefined : text("AGENT_APP_REVIEW_SESSION_TOKEN", /^[\x21-\x7e]{1,8192}$/u);
  const approvalRef = text("AGENT_APP_REVIEW_APPROVAL_REF", /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u), acceptanceId = text("AGENT_APP_REVIEW_ACCEPTANCE_ID", /^[a-f0-9]{64}$/u);
  const timeoutMs = Number(text("AGENT_APP_REVIEW_TIMEOUT_MS", /^[1-9][0-9]{3,4}$/u)), maxCalls = Number(text("AGENT_APP_REVIEW_MAX_CALLS", /^[1-9][0-9]{0,4}$/u));
  if (timeoutMs > 30000 || maxCalls > 10000) throw invalid();
  const scopeHash = safetyHash(JSON.stringify({ provider: "aliyun-green", version: "2022-03-02", accessKeyId, region: "cn-shenzhen", service: "baselineCheck", policyVersion: "ali-green-baseline-none-v1", approvalRef, input: "green-temporary-upload-v1" }));
  return Object.freeze({ provider: "aliyun-green" as const, credentials: Object.freeze({ accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) }),
    region: "cn-shenzhen" as const, service: "baselineCheck" as const, policyVersion: "ali-green-baseline-none-v1", approvalRef, scopeHash, acceptanceId, timeoutMs, maxCalls });
}
