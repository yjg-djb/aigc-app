import { aiServiceAdmissionKeys, loadAiServiceAdmission } from "./ai-service-admission.ts";
import { managementAppEnabled, MANAGEMENT_APP_SCHEMA } from "./management-app-configuration.mjs";
import { selectDesignerOrderHostProfile } from "./designer-order-host-profile.ts";
import { loadDesignerOrderResourceConfiguration } from "./designer-order-configuration.ts";
import { accountingConfiguration, paymentRuntimeKeys } from "./alipay-accounting-channel.ts";
import { isAbsolute } from "node:path";
import { deploymentKeys, designerDeploymentEnabled, designerRuntimeModeAllowed } from "./designer-deployment-profile.mjs";
export const AGENT_APP_API_SCHEMA = "0116_oss_private_storage_candidate";
export const DESIGNER_APP_API_SCHEMA = "0117_designer_session_candidate";
export const TRY_ON_APP_API_SCHEMA = "0119_display_try_on_candidate";
export const HELD_APP_API_SCHEMA = "0120_agent_held_adjudication_candidate";
export const TRY_ON_V2_APP_API_SCHEMA = "0121_display_try_on_v2_candidate";
const fixed = Object.freeze({ SKIP_LOCAL_ENV_FILE: "true",
  CANDIDATE_AGENT_APP_API_ENABLED: "local-acceptance-only",
  AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", AI_ENGINE_ENABLED: "false", AI_INLINE_WORKER: "false",
  OBSERVABILITY_INLINE_WORKER: "false", PAYMENT_QUERY_INLINE_WORKER: "false", REFUND_COMMAND_INLINE_WORKER: "false" });
const keys = ["APP_RUNTIME_MODE", ...Object.keys(fixed), "MANAGEMENT_SUPERVISION_ENABLED", "MANAGEMENT_ACCOUNTS_ENABLED", "APP_SCHEMA_VERSION", "AGENT_APP_DESIGNER_ENABLED", "AGENT_APP_TRY_ON_ENABLED", "AGENT_APP_TRY_ON_V2_ENABLED", "AGENT_APP_HELD_ADJUDICATION_ENABLED", "CANDIDATE_PRIVATE_OPERATIONS_SCOPE", "DATABASE_URL", "OIDC_ISSUER_URL", "OIDC_AUDIENCE", "OIDC_JWKS_URL"];
keys.push("CANDIDATE_DESIGNER_ORDER_HOST_PROFILE", "CANDIDATE_DESIGNER_ORDERS_ENABLED", "DESIGNER_ORDERS_STORAGE_IDENTITY", "AGENT_APP_STORAGE_IDENTITY");
keys.push("CANDIDATE_DESIGNER_ORDER_API_ENABLED", "API_HOST", "API_PORT", "ALIPAY_SERVER_CONFIG_PATH", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET");
keys.push("CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED", "CANDIDATE_AGENT_APP_ENABLED");
keys.push("CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE", ...paymentRuntimeKeys);
keys.push(...aiServiceAdmissionKeys);
keys.push(...deploymentKeys, "APP_RELEASE_SHA", "DISPLAY_PRODUCTS_ENABLED", "VEHICLE_DISPLAY_ENABLED", "CREATIVE_MATERIALS_ENABLED");
const invalid = () => Object.assign(new Error("Agent App companion configuration is invalid."), { code: "AGENT_APP_API_CONFIGURATION_INVALID", statusCode: 500 });
for (const domain of ["STORE", "PLATFORM"]) {
  for (const field of ["ISSUER_URL", "AUDIENCE", "CLIENT_ID", "JWKS_URL"]) keys.push(`${domain}_OIDC_${field}`);
}

/** Explicit API opt-in is separate from the Agent worker host opt-in.
 * Call before environment-file loading and before allocating runtime resources. */
export function assertAgentAppApiProfileSupported(environment) {
  loadAiServiceAdmission(environment);
  const profile = selectDesignerOrderHostProfile(environment);
  const enabled = environment.CANDIDATE_DESIGNER_ORDER_API_ENABLED;
  const paymentProfile = environment.CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE;
  const deployed = designerDeploymentEnabled(environment);
  if (!profile) { if (enabled !== undefined && enabled !== "false" || paymentProfile !== undefined) throw invalid(); return; }
  if (enabled !== "local-acceptance-only") throw Object.assign(
    new Error("Designer order API companion integration is required."),
    { code: "DESIGNER_ORDER_API_INTEGRATION_REQUIRED", statusCode: 503 },
  );
  const resources = loadDesignerOrderResourceConfiguration(environment);
  // The same pinned payment profile may use either its original local signer or the dedicated accounting service.
  const alipay = environment.ALIPAY_SERVER_CONFIG_PATH;
  const external = accountingConfiguration(environment,"external");
  const local = typeof alipay === "string" && isAbsolute(alipay) && alipay === alipay.trim()
    && !alipay.startsWith("//") && !alipay.startsWith("\\\\");
  if (paymentProfile === undefined) {
    if (alipay !== undefined || external) throw invalid();
  } else if (paymentProfile !== (deployed ? "alipay-edge-acceptance" : "alipay-loopback-acceptance")
    || (!external && !local) || environment.CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED !== "local-acceptance-only"
    || environment.CANDIDATE_AGENT_APP_ENABLED !== "local-acceptance-only") throw invalid();
  if (!designerRuntimeModeAllowed(environment) || Object.entries(fixed).some(([key, value]) => environment[key] !== value)
    || resources.databaseUrl !== environment.DATABASE_URL
    || resources.identity.issuer !== environment.OIDC_ISSUER_URL
    || resources.identity.audience !== environment.OIDC_AUDIENCE
    || resources.identity.jwksUrl !== environment.OIDC_JWKS_URL
    || !deployed && !["127.0.0.1", "::1"].includes(environment.API_HOST)
    || !/^(0|[1-9][0-9]{0,4})$/u.test(environment.API_PORT ?? "") || Number(environment.API_PORT) > 65535
    || ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"].some(key => environment[key] !== undefined)) throw invalid();
}

/** Ordinary account/content/admin API on the explicitly migrated Agent schema; no Agent execution here. */
export function validateAgentAppApiEnvironment(environment, requested, captured) {
  try {
    assertAgentAppApiProfileSupported(environment);
    const profile = selectDesignerOrderHostProfile(environment);
    if (!environment || !designerRuntimeModeAllowed(environment) || Object.entries(fixed).some(([key, value]) => environment[key] !== value)) throw invalid();
    const management = managementAppEnabled(environment);
    if (management && environment.AGENT_APP_TRY_ON_V2_ENABLED !== "true") throw invalid();
    const designer=environment.AGENT_APP_DESIGNER_ENABLED;
    const tryOn=environment.AGENT_APP_TRY_ON_ENABLED;
    const held=environment.AGENT_APP_HELD_ADJUDICATION_ENABLED;
    const tryOnV2=environment.AGENT_APP_TRY_ON_V2_ENABLED;
    if(tryOnV2!==undefined&&tryOnV2!=="true"&&tryOnV2!=="false" || tryOnV2==="true"&&held!=="true")throw invalid();
    if(held!==undefined&&held!=="true"&&held!=="false" || held==="true"&&tryOn!=="true")throw invalid();
    if(tryOn!==undefined&&tryOn!=="true"&&tryOn!=="false" || tryOn==="true"&&designer!=="true")throw invalid();
    if(designer!==undefined&&designer!=="true"&&designer!=="false"
      ||environment.APP_SCHEMA_VERSION!==(profile?.schema ?? (management?MANAGEMENT_APP_SCHEMA:tryOnV2==="true"?TRY_ON_V2_APP_API_SCHEMA:held==="true"?HELD_APP_API_SCHEMA:tryOn==="true"?TRY_ON_APP_API_SCHEMA:designer==="true"?DESIGNER_APP_API_SCHEMA:AGENT_APP_API_SCHEMA)))throw invalid();
    const submissionScope = environment.CANDIDATE_PRIVATE_OPERATIONS_SCOPE;
    if (!/^[a-f0-9]{64}$/u.test(submissionScope ?? "")) throw invalid();
    for (const key of ["DATABASE_URL", "OIDC_ISSUER_URL", "OIDC_JWKS_URL"]) {
      const value = environment[key];
      if (typeof value !== "string" || !value || value !== value.trim()) throw invalid();
      const parsed = new URL(value), database = key === "DATABASE_URL";
      if (!(database ? ["postgres:", "postgresql:"] : ["https:", "http:"]).includes(parsed.protocol)
        || !parsed.hostname || parsed.search || parsed.hash
        || (database ? !parsed.username || !parsed.password || parsed.pathname.length < 2 : parsed.username || parsed.password)) throw invalid();
    }
    if (!/^[\x21-\x7e]{1,255}$/u.test(environment.OIDC_AUDIENCE ?? "")) throw invalid();
    if (requested !== undefined && (!requested || typeof requested !== "object" || Array.isArray(requested)
      || Object.keys(requested).join(",") !== "submissionScope" || requested.submissionScope !== submissionScope)) throw invalid();
    if (captured !== undefined && keys.some(key => captured[key] !== environment[key])) throw invalid();
    if (captured !== undefined && profile && [...new Set([...Object.keys(environment), ...Object.keys(captured)])]
      .some(key => (key.startsWith("DESIGNER_ORDERS_") || key.startsWith("AGENT_APP_")) && captured[key] !== environment[key])) throw invalid();
    return Object.freeze({ submissionScope });
  } catch { throw invalid(); }
}
