import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

type Environment = Readonly<Record<string, string | undefined>>;
export const aiServiceAdmissionKeys = ["AI_SERVICE_MODE", "AI_SERVICE_READINESS_PATH", "AI_SERVICE_READINESS_SHA256"] as const;
export const aiPublicRequirements = ["serviceRegistration", "modelAuthorization", "contentSafety", "generatedContentLabels", "complaints", "privacy", "releaseApproval"] as const;
export interface PublicAiAdmission {
  readonly mode: "public";
  readonly readinessSha256: string;
  readonly releaseSha: string;
  readonly expiresAt: string;
  readonly models: Readonly<{ provider: "direct-ark"; image: string; vision: string; text: string }>;
}
export type AiServiceAdmission = Readonly<{ mode: "internal-test" }> | PublicAiAdmission;
export const internalAiAdmission: AiServiceAdmission = Object.freeze({ mode: "internal-test" });
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
function fail(code: string): never {
  throw Object.assign(Error("公众 AI 服务准入条件未满足，请核对发布审核材料。"), { code, statusCode: 503 });
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail("AI_PUBLIC_READINESS_INVALID");
  return value as Record<string, unknown>;
}
function exact(value: Record<string, unknown>, keys: readonly string[]) {
  if (Object.keys(value).sort().join(",") !== [...keys].sort().join(",")) fail("AI_PUBLIC_READINESS_INVALID");
}
function text(value: unknown): value is string { return typeof value === "string" && value.length > 0 && value.length <= 200 && value === value.trim() && ![...value].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127); }
function timestamp(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/u.test(value)) return fail("AI_PUBLIC_READINESS_INVALID");
  const result = Date.parse(value);
  if (!Number.isFinite(result) || new Date(result).toISOString() !== value) return fail("AI_PUBLIC_READINESS_INVALID");
  return result;
}

/** Operator-reviewed evidence, not an automatic legal determination. No evidence is generated here.
 * The installer must pin this document and every referenced evidence file after the actual review. */
export function verifyAiPublicReadiness(bytes: Uint8Array, expectedSha: string, environment: Environment,
  readEvidence: (name: string) => Uint8Array, now = Date.now(), requireCurrent = true): PublicAiAdmission {
  if (!sha(expectedSha) || bytes.byteLength > 65536 || digest(bytes) !== expectedSha) fail("AI_PUBLIC_READINESS_DIGEST_MISMATCH");
  let raw: unknown;
  try { raw = JSON.parse(Buffer.from(bytes).toString("utf8")); } catch { return fail("AI_PUBLIC_READINESS_INVALID"); }
  const value = record(raw);
  exact(value, ["format", "releaseSha", "schemaVersion", "appOrigin", "approvedAt", "expiresAt", "models", "requirements"]);
  if (value.format !== "ido-public-ai-readiness-v1" || !/^[a-f0-9]{40}$/u.test(String(value.releaseSha))
    || value.releaseSha !== environment.APP_RELEASE_SHA || value.schemaVersion !== environment.APP_SCHEMA_VERSION
    || value.appOrigin !== environment.APP_ORIGIN) fail("AI_PUBLIC_READINESS_BINDING_MISMATCH");
  try {
    const origin = new URL(String(value.appOrigin));
    if (origin.protocol !== "https:" || origin.origin !== value.appOrigin || origin.username || origin.password) throw Error();
  } catch { fail("AI_PUBLIC_READINESS_BINDING_MISMATCH"); }
  const approved = timestamp(value.approvedAt), expires = timestamp(value.expiresAt);
  if (approved > now || expires <= approved || expires - approved > 366 * 86400000) fail("AI_PUBLIC_READINESS_INVALID");
  if (requireCurrent && expires <= now) fail("AI_PUBLIC_READINESS_EXPIRED");
  const models = record(value.models);
  exact(models, ["provider", "image", "vision", "text"]);
  if (models.provider !== "direct-ark" || ![models.image, models.vision, models.text].every(text)
    || models.text !== environment.AGENT_APP_DESIGNER_MODEL) fail("AI_PUBLIC_MODELS_MISMATCH");
  let policies: Record<string, unknown>;
  try { policies = record(JSON.parse(environment.AGENT_APP_POLICIES ?? "")); } catch { return fail("AI_PUBLIC_MODELS_MISMATCH"); }
  for (const lane of ["creative", "display"]) {
    const policy = record(policies[lane]);
    if (policy.provider !== models.provider || policy.model !== models.image) fail("AI_PUBLIC_MODELS_MISMATCH");
  }
  const requirements = record(value.requirements);
  exact(requirements, aiPublicRequirements);
  for (const name of aiPublicRequirements) {
    const evidence = record(requirements[name]);
    exact(evidence, ["status", "reference", "file", "sha256"]);
    if (evidence.status !== "verified" || !text(evidence.reference) || !sha(evidence.sha256)
      || typeof evidence.file !== "string" || !/^[a-z0-9][a-z0-9._-]{0,119}$/u.test(evidence.file)) fail("AI_PUBLIC_EVIDENCE_REQUIRED");
    let data: Uint8Array;
    try { data = readEvidence(evidence.file); } catch { return fail("AI_PUBLIC_EVIDENCE_REQUIRED"); }
    if (!data.byteLength || data.byteLength > 10485760 || digest(data) !== evidence.sha256) fail("AI_PUBLIC_EVIDENCE_DIGEST_MISMATCH");
  }
  return Object.freeze({ mode: "public", readinessSha256: expectedSha, releaseSha: String(value.releaseSha), expiresAt: String(value.expiresAt),
    models: Object.freeze({ provider: "direct-ark", image: String(models.image), vision: String(models.vision), text: String(models.text) }) });
}

/** Root-owned immutable installer inputs. A runtime process cannot grant itself public access. */
function readPinnedFile(path: string, maxBytes: number): Uint8Array {
  if (!isAbsolute(path) || path.startsWith("//") || path.startsWith("\\\\")) return fail("AI_PUBLIC_READINESS_FILE_INVALID");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== 0 || stat.nlink !== 1 || ![0o400, 0o444].includes(stat.mode & 0o777)
      || stat.size < 1 || stat.size > maxBytes) fail("AI_PUBLIC_READINESS_FILE_INVALID");
    const bytes = readFileSync(fd);
    if (bytes.length !== stat.size) fail("AI_PUBLIC_READINESS_FILE_INVALID");
    return bytes;
  } finally { closeSync(fd); }
}
export function loadAiServiceAdmission(environment: Environment): AiServiceAdmission {
  const mode = environment.AI_SERVICE_MODE;
  if (mode === undefined || mode === "internal-test") {
    if (aiServiceAdmissionKeys.slice(1).some(key => environment[key] !== undefined)) fail("AI_PUBLIC_MODE_CONFIGURATION_INVALID");
    return internalAiAdmission;
  }
  if (mode !== "public") fail("AI_PUBLIC_MODE_CONFIGURATION_INVALID");
  // This public admission belongs only to the managed host, not the old generic AI or payment lanes.
  if (environment.AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED !== "false" || environment.AI_ENGINE_ENABLED !== "false"
    || environment.CANDIDATE_AGENT_APP_ENABLED !== "local-acceptance-only" || environment.CANDIDATE_AGENT_APP_API_ENABLED !== "local-acceptance-only"
    || environment.AGENT_APP_REVIEW_MODE !== "aliyun-green" || environment.AI_OPERATIONS_ENABLED !== "true"
    || environment.AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED !== "true") fail("AI_PUBLIC_MANAGED_CONFIGURATION_REQUIRED");
  const path = environment.AI_SERVICE_READINESS_PATH, hash = environment.AI_SERVICE_READINESS_SHA256;
  if (!path || !hash) fail("AI_PUBLIC_READINESS_REQUIRED");
  try { return verifyAiPublicReadiness(readPinnedFile(path, 65536), hash, environment, name => readPinnedFile(join(dirname(path), "evidence", name), 10485760), Date.now(), false); }
  catch (error) {
    if (error && typeof error === "object" && "code" in error && String(error.code).startsWith("AI_PUBLIC_")) throw error;
    return fail("AI_PUBLIC_READINESS_FILE_INVALID");
  }
}
export function assertAiServiceAdmissionCurrent(admission: AiServiceAdmission, now = Date.now()): void {
  if (admission.mode === "public" && Date.parse(admission.expiresAt) <= now) fail("AI_PUBLIC_READINESS_EXPIRED");
}
/** Public and internal callers must agree with the engine; no legacy manifest can impersonate public readiness. */
export function assertAgentServiceAdmission(manifest: Record<string, unknown>, admission: AiServiceAdmission, requireCurrent = true): void {
  if (requireCurrent) assertAiServiceAdmissionCurrent(admission);
  if (admission.mode === "internal-test") {
    if (manifest.real_user_traffic_allowed !== false || manifest.managed_service_admission !== undefined
      && record(manifest.managed_service_admission).mode !== "internal-test") throw Object.assign(Error("Agent 内部测试合同不匹配"), { code: "AI_ENGINE_CONTRACT_MISMATCH", statusCode: 502 });
    return;
  }
  const remote = record(manifest.managed_service_admission);
  const models = record(remote.models);
  if (manifest.real_user_traffic_allowed !== (Date.parse(admission.expiresAt) > Date.now()) || remote.mode !== "public" || remote.readiness_sha256 !== admission.readinessSha256
    || remote.release_sha !== admission.releaseSha || remote.expires_at !== admission.expiresAt
    || Object.entries(admission.models).some(([key, value]) => models[key] !== value)) fail("AI_PUBLIC_ENGINE_CONTRACT_MISMATCH");
}

export function assertManagedPublicAiHost(admission: AiServiceAdmission, host: unknown, companion: unknown): void {
  if (admission.mode !== "public") return;
  if (!host || typeof host !== "object" || !companion
    || ["handleRequest", "readiness", "assertCompanionEnvironment"].some(key => typeof (host as Record<string, unknown>)[key] !== "function")) fail("AI_PUBLIC_MANAGED_HOST_REQUIRED");
}

/** Every new upstream POST is bound at the receiving Agent, including after an independent restart. */
export function aiSubmissionHeaders(admission: AiServiceAdmission): Readonly<Record<string, string>> {
  assertAiServiceAdmissionCurrent(admission);
  return admission.mode === "public" ? { "X-IDO-AI-Readiness-SHA256": admission.readinessSha256 } : {};
}

/** Offline deployment comparison. Call only with admission verified from the pinned API document. */
export function assertAiServiceRuntimePair(api: Environment, agent: Environment, admission: AiServiceAdmission): void {
  if (admission.mode === "internal-test") {
    if (![undefined, "internal-test"].includes(api.AI_SERVICE_MODE) || aiServiceAdmissionKeys.slice(1).some(key => api[key] !== undefined)
      || ![undefined, "internal-test"].includes(agent.AI_SERVICE_MODE)
      || Object.entries(agent).some(([key, value]) => key.startsWith("AI_SERVICE_") && key !== "AI_SERVICE_MODE" && value !== undefined)) fail("AI_PUBLIC_ENGINE_CONTRACT_MISMATCH");
    return;
  }
  if (api.AI_SERVICE_MODE !== "public" || agent.AI_SERVICE_MODE !== "public"
    || api.AI_SERVICE_READINESS_SHA256 !== admission.readinessSha256 || agent.AI_SERVICE_READINESS_SHA256 !== admission.readinessSha256
    || api.APP_RELEASE_SHA !== admission.releaseSha || agent.AI_SERVICE_RELEASE_SHA !== admission.releaseSha
    || agent.AI_SERVICE_SCHEMA_VERSION !== api.APP_SCHEMA_VERSION || agent.AI_SERVICE_APP_ORIGIN !== api.APP_ORIGIN
    || agent.DIRECT_ARK_IMAGE_MODEL !== admission.models.image || agent.DIRECT_ARK_VISION_MODEL !== admission.models.vision
    || agent.AI_SERVICE_TEXT_MODEL !== admission.models.text || api.AGENT_APP_DESIGNER_MODEL !== admission.models.text
    || agent.TASK_STORE_BACKEND !== "postgres"
    || ["TASK_QUEUE_ENABLED", "DIRECT_ARK_ENABLED", "AI_OPERATIONS_ENABLED", "VISUAL_REVIEW_REQUIRED", "PRESENTATION_REVIEW_REQUIRED"].some(key => agent[key] !== "true")) fail("AI_PUBLIC_ENGINE_CONTRACT_MISMATCH");
}
