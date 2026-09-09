import { safetyError, safetyHash } from "../context/agent-safety-review.ts";

export function loadAgentSafetyConfiguration(environment: Readonly<Record<string, string | undefined>>) {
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
  return Object.freeze({ secretId, secretKey, sessionToken, region, bizType, policyVersion, approvalRef, scopeHash, acceptanceId,
    timeoutMs: integer("AGENT_APP_REVIEW_TIMEOUT_MS", 1000, 30000), maxCalls: integer("AGENT_APP_REVIEW_MAX_CALLS", 1, 10000) });
}
