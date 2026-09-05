import { open, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const RELEASE_EVIDENCE_SCHEMA_VERSION = 2;
export const RELEASE_CANDIDATE_SCHEMA_VERSION = 1;
export const RELEASE_EVIDENCE_SCOPES = Object.freeze(["core-controlled-beta", "full-release"]);
export const RELEASE_EVIDENCE_MAX_BYTES = 65_536;

const SHA = /^[a-f0-9]{40}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const SCHEMA = /^\d{4}_[a-z0-9_]{1,96}$/u;
const API = /^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9._-]{0,47}$/u;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/u;
const BINDING_KEYS = ["environment", "scope", "releaseSha", "apiContractVersion", "databaseSchemaVersion"];
const COMMON_CHECKS = ["verify", "postgresContracts", "databaseBackup", "restoreDrill", "apiReadiness"];
const FULL_CHECKS = ["workerRelease", "alertDelivery"];
const ARTIFACT_KEYS = ["passed", "performed", "artifactId", "artifactSha256", "completedAt", "binding"];
const CLOSED_CAPABILITIES = ["realAiTraffic", "payments", "refunds", "push", "mediaUpload", "sharing", "reporting", "internalRelease"];
const EXTRA_KEYS = {
  verify: [],
  postgresContracts: ["suiteCount", "suitesPassed", "testsPassed", "testsFailed", "testsSkipped", "isolatedDatabases", "cleanupVerified"],
  databaseBackup: ["format", "backupSha256", "sourceDatabaseId", "sourceSchemaVersion"],
  restoreDrill: ["backupSha256", "sourceDatabaseId", "restoredDatabaseId", "restoredSchemaVersion", "dataVerified", "ledgerVerified"],
  apiReadiness: ["httpStatus", "healthRequestId", "requestId", "schemaCompatible"],
  workerRelease: ["compatible"],
  alertDelivery: ["delivered"],
};

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
}
function matches(value, pattern) { return typeof value === "string" && value.length <= 128 && pattern.test(value); }
function timestamp(value) {
  if (typeof value !== "string" || value.length !== 24 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) return null;
  const result = Date.parse(value);
  return Number.isFinite(result) && new Date(result).toISOString() === value ? result : null;
}
function positive(value) { return Number.isSafeInteger(value) && value > 0 && value <= 10_000_000; }
function hasExactKeys(value, keys) {
  const item = object(value);
  if (!item) return false;
  const actual = Object.keys(item);
  return actual.length === keys.length && actual.every(key => keys.includes(key));
}
function report(errors, scope = null) {
  return { ok: errors.length === 0, errors, scope, validationKind: "artifact-metadata-only",
    artifactValidationOnly: true, liveChecksPerformed: false, deploymentReady: false };
}

/**
 * Candidate is independently supplied by the caller/release review, never derived from evidence.
 * This checks declared artifact metadata and exact bindings, not artifact contents, actual database
 * restoration, source provenance, real devices, capability approval or authority to deploy.
 * A local PostgreSQL runner report is not itself release evidence: review it and reference its
 * artifact ID/digest only after final candidate/source provenance and cleanup are established.
 */
export function validateReleaseEvidence(value, expectedCandidate) {
  const failures = new Set();
  const add = (condition, code) => { if (!condition && failures.size < 64) failures.add(code); };
  const candidate = object(expectedCandidate);
  add(hasExactKeys(candidate, ["schemaVersion", ...BINDING_KEYS, "postgresSuiteCount", "postgresTestCount"]), "CANDIDATE_SHAPE_INVALID");
  if (!candidate) return report([...failures]);
  add(candidate.schemaVersion === RELEASE_CANDIDATE_SCHEMA_VERSION, "CANDIDATE_SCHEMA_INVALID");
  add(candidate.environment === "staging" || candidate.environment === "production", "CANDIDATE_ENVIRONMENT_INVALID");
  add(RELEASE_EVIDENCE_SCOPES.includes(candidate.scope), "CANDIDATE_SCOPE_INVALID");
  add(candidate.scope !== "core-controlled-beta" || candidate.environment === "staging", "CORE_BETA_STAGING_ONLY");
  add(matches(candidate.releaseSha, SHA), "CANDIDATE_RELEASE_INVALID");
  add(matches(candidate.apiContractVersion, API), "CANDIDATE_API_INVALID");
  add(matches(candidate.databaseSchemaVersion, SCHEMA), "CANDIDATE_DATABASE_SCHEMA_INVALID");
  add(positive(candidate.postgresSuiteCount) && positive(candidate.postgresTestCount), "CANDIDATE_POSTGRES_COUNTS_INVALID");
  if (failures.size > 0) return report([...failures]);

  const document = object(value);
  const fullRelease = candidate.scope === "full-release";
  const checks = [...COMMON_CHECKS, ...(fullRelease ? FULL_CHECKS : [])];
  const rootKeys = ["schemaVersion", ...BINDING_KEYS, "status", "generatedAt", ...checks, ...(fullRelease ? [] : ["closedCapabilities"])];
  add(hasExactKeys(document, rootKeys), "EVIDENCE_SHAPE_INVALID");
  if (!document) return report([...failures], candidate.scope);
  add(document.schemaVersion === RELEASE_EVIDENCE_SCHEMA_VERSION, "EVIDENCE_SCHEMA_INVALID");
  add(document.status === "ready", "RELEASE_NOT_READY");
  for (const key of BINDING_KEYS) add(document[key] === candidate[key], `EVIDENCE_BINDING_MISMATCH:${key}`);
  const generatedAt = timestamp(document.generatedAt);
  add(generatedAt !== null, "EVIDENCE_TIMESTAMP_INVALID");

  if (!fullRelease) {
    add(hasExactKeys(document.closedCapabilities, CLOSED_CAPABILITIES), "CORE_CAPABILITY_SHAPE_INVALID");
    const capabilities = object(document.closedCapabilities) ?? {};
    add(CLOSED_CAPABILITIES.every(key => capabilities[key] === false), "CORE_CAPABILITY_NOT_CLOSED");
  }

  const artifactIds = new Set();
  for (const name of checks) {
    const item = object(document[name]);
    add(hasExactKeys(item, [...ARTIFACT_KEYS, ...EXTRA_KEYS[name]]), `CHECK_SHAPE_INVALID:${name}`);
    if (!item) continue;
    add(item.passed === true && item.performed === true, `CHECK_NOT_PERFORMED_OR_FAILED:${name}`);
    add(matches(item.artifactId, UUID) && !artifactIds.has(item.artifactId), `ARTIFACT_ID_INVALID:${name}`);
    artifactIds.add(item.artifactId);
    add(matches(item.artifactSha256, SHA256), `ARTIFACT_DIGEST_INVALID:${name}`);
    const completedAt = timestamp(item.completedAt);
    add(completedAt !== null && generatedAt !== null && completedAt <= generatedAt, `ARTIFACT_TIMESTAMP_INVALID:${name}`);
    add(hasExactKeys(item.binding, BINDING_KEYS), `ARTIFACT_BINDING_INVALID:${name}`);
    const binding = object(item.binding) ?? {};
    add(BINDING_KEYS.every(key => binding[key] === candidate[key]), `ARTIFACT_BINDING_MISMATCH:${name}`);
  }

  const postgres = object(document.postgresContracts) ?? {};
  add(postgres.suiteCount === candidate.postgresSuiteCount && postgres.suitesPassed === candidate.postgresSuiteCount
    && postgres.testsPassed === candidate.postgresTestCount
    && postgres.testsFailed === 0 && postgres.testsSkipped === 0 && postgres.isolatedDatabases === true
    && postgres.cleanupVerified === true, "POSTGRES_CONTRACT_EVIDENCE_INCOMPLETE");
  const backup = object(document.databaseBackup) ?? {};
  add(backup.format === "pg-custom" && matches(backup.backupSha256, SHA256)
    && matches(backup.sourceDatabaseId, UUID) && matches(backup.sourceSchemaVersion, SCHEMA), "BACKUP_EVIDENCE_INVALID");
  const restore = object(document.restoreDrill) ?? {};
  add(matches(restore.backupSha256, SHA256) && restore.backupSha256 === backup.backupSha256
    && matches(restore.sourceDatabaseId, UUID) && restore.sourceDatabaseId === backup.sourceDatabaseId
    && matches(restore.restoredDatabaseId, UUID) && restore.restoredDatabaseId !== restore.sourceDatabaseId
    && matches(restore.restoredSchemaVersion, SCHEMA) && restore.restoredSchemaVersion === backup.sourceSchemaVersion
    && restore.dataVerified === true && restore.ledgerVerified === true, "RESTORE_EVIDENCE_INVALID");
  const backupTime = timestamp(backup.completedAt), restoreTime = timestamp(restore.completedAt);
  add(backupTime !== null && restoreTime !== null && restoreTime >= backupTime, "RESTORE_PRECEDES_BACKUP");
  const readiness = object(document.apiReadiness) ?? {};
  add(readiness.httpStatus === 200 && matches(readiness.healthRequestId, REQUEST_ID)
    && matches(readiness.requestId, REQUEST_ID) && readiness.schemaCompatible === true, "READINESS_EVIDENCE_INVALID");
  if (fullRelease) {
    add(object(document.workerRelease)?.compatible === true, "WORKER_RELEASE_NOT_VERIFIED");
    add(object(document.alertDelivery)?.delivered === true, "ALERT_DELIVERY_NOT_VERIFIED");
  }
  return report([...failures], candidate.scope);
}

class EvidenceInputError extends Error {
  constructor(code) { super(code); this.code = code; }
}

export function parseReleaseEvidenceArguments(args) {
  if (args.length !== 4) throw new EvidenceInputError("EVIDENCE_ARGUMENTS_INVALID");
  const parsed = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index], path = args[index + 1];
    if (!["--candidate", "--evidence"].includes(flag) || Object.hasOwn(parsed, flag)
      || typeof path !== "string" || !path || path.length > 4096 || path.startsWith("--")) {
      throw new EvidenceInputError("EVIDENCE_ARGUMENTS_INVALID");
    }
    parsed[flag] = path;
  }
  return { candidatePath: parsed["--candidate"], evidencePath: parsed["--evidence"] };
}

async function readBoundedJson(path) {
  const handle = await open(path, "r");
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size < 1 || stats.size > RELEASE_EVIDENCE_MAX_BYTES) throw new EvidenceInputError("EVIDENCE_FILE_SIZE_INVALID");
    const buffer = Buffer.alloc(RELEASE_EVIDENCE_MAX_BYTES + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset > RELEASE_EVIDENCE_MAX_BYTES) throw new EvidenceInputError("EVIDENCE_FILE_SIZE_INVALID");
    try { return JSON.parse(buffer.subarray(0, offset).toString("utf8")); }
    catch { throw new EvidenceInputError("EVIDENCE_JSON_INVALID"); }
  } finally {
    await handle.close();
  }
}

async function main() {
  const paths = parseReleaseEvidenceArguments(process.argv.slice(2));
  const [candidatePath, evidencePath] = await Promise.all([realpath(resolve(paths.candidatePath)), realpath(resolve(paths.evidencePath))]);
  if (candidatePath === evidencePath) throw new EvidenceInputError("CANDIDATE_EVIDENCE_MUST_BE_SEPARATE");
  const [candidate, evidence] = await Promise.all([readBoundedJson(candidatePath), readBoundedJson(evidencePath)]);
  const result = validateReleaseEvidence(evidence, candidate);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    const code = error instanceof EvidenceInputError ? error.code : "EVIDENCE_INPUT_UNAVAILABLE";
    process.stderr.write(`${JSON.stringify(report([code]))}\n`);
    process.exitCode = 1;
  });
}
