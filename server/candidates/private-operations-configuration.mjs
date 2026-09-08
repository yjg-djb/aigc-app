export const PRIVATE_OPERATIONS_CANDIDATE_SCHEMA = "0102_ai_private_storage_identity_candidate";

const fixed = Object.freeze({
  APP_RUNTIME_MODE: "staging",
  SKIP_LOCAL_ENV_FILE: "true",
  CANDIDATE_PRIVATE_OPERATIONS_ENABLED: "local-acceptance-only",
  APP_SCHEMA_VERSION: PRIVATE_OPERATIONS_CANDIDATE_SCHEMA,
  AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false",
  AI_ENGINE_ENABLED: "false",
  AI_INLINE_WORKER: "false",
  OBSERVABILITY_INLINE_WORKER: "false",
  PAYMENT_QUERY_INLINE_WORKER: "false",
  REFUND_COMMAND_INLINE_WORKER: "false",
});
const required = Object.freeze([...Object.keys(fixed), "CANDIDATE_PRIVATE_OPERATIONS_SCOPE", "DATABASE_URL", "OIDC_ISSUER_URL", "OIDC_AUDIENCE", "OIDC_JWKS_URL"]);
const invalid = () => Object.assign(new Error("私有任务管理仅允许显式配置的本地候选验收。"), {
  code: "PRIVATE_OPERATIONS_CANDIDATE_CONFIGURATION_INVALID", statusCode: 500,
});

function url(value, protocols) {
  if (typeof value !== "string" || value !== value.trim() || !value) throw invalid();
  let result;
  try { result = new URL(value); } catch { throw invalid(); }
  if (!protocols.includes(result.protocol) || !result.hostname || result.search || result.hash) throw invalid();
  return result;
}

/** Pure admission check. Return only public scope; errors never echo a URL, credential or token.
 * A cached bootstrap must have been imported under this same explicit configuration.
 */
export function validatePrivateOperationsCandidateEnvironment(environment = process.env, requested, bootstrapEnvironment) {
  if (!environment || Object.entries(fixed).some(([key, value]) => environment[key] !== value)) throw invalid();
  const submissionScope = environment.CANDIDATE_PRIVATE_OPERATIONS_SCOPE;
  if (typeof submissionScope !== "string" || !/^[a-f0-9]{64}$/u.test(submissionScope)) throw invalid();
  const database = url(environment.DATABASE_URL, ["postgres:", "postgresql:"]);
  if (!database.username || !database.password || database.pathname.length < 2) throw invalid();
  for (const key of ["OIDC_ISSUER_URL", "OIDC_JWKS_URL"]) {
    const identity = url(environment[key], ["http:", "https:"]);
    if (identity.username || identity.password) throw invalid();
  }
  const audience = environment.OIDC_AUDIENCE;
  if (typeof audience !== "string" || !/^[\x21-\x7e]{1,255}$/u.test(audience)) throw invalid();
  if (requested !== undefined && (!requested || typeof requested !== "object" || Array.isArray(requested)
    || Object.keys(requested).length !== 1 || Object.keys(requested)[0] !== "submissionScope" || requested.submissionScope !== submissionScope)) throw invalid();
  if (bootstrapEnvironment !== undefined && (!bootstrapEnvironment || required.some(key => bootstrapEnvironment[key] !== environment[key]))) throw invalid();
  return Object.freeze({ submissionScope });
}
