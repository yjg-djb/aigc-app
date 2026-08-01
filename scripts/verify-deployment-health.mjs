import { resolve } from "node:path";

import { positionalArgs } from "./lib/cli-args.mjs";

const projectRoot = resolve(process.cwd());
const HEALTH_EVIDENCE_MAX_AGE_MS = 15 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export function validateDeploymentHealth({
  readiness,
  worker,
  expectedReleaseSha,
  expectedSchemaVersion,
}) {
  const errors = [];
  const add = (condition, code) => {
    if (!condition) errors.push(code);
  };

  add(readiness?.ok === true, "API_NOT_READY");
  add(readiness?.releaseSha === expectedReleaseSha, "API_RELEASE_MISMATCH");
  add(
    readiness?.expectedSchemaVersion === expectedSchemaVersion,
    "EXPECTED_SCHEMA_MISMATCH",
  );
  add(
    readiness?.databaseSchemaVersion === expectedSchemaVersion,
    "DATABASE_SCHEMA_MISMATCH",
  );
  add(readiness?.schemaCompatible === true, "DATABASE_SCHEMA_INCOMPATIBLE");
  add(worker?.ok === true, "WORKER_NOT_READY");
  add(worker?.releaseSha === expectedReleaseSha, "WORKER_API_RELEASE_MISMATCH");
  add(
    worker?.expectedWorkerReleaseSha === expectedReleaseSha,
    "WORKER_EXPECTED_RELEASE_MISMATCH",
  );
  add(worker?.workerReleaseCompatible === true, "WORKER_RELEASE_MISMATCH");

  return { ok: errors.length === 0, errors };
}

function validDate(value) {
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function createDeploymentHealthEvidence({
  environment,
  projectRef,
  releaseSha,
  schemaVersion,
  readinessHttpStatus,
  workerHttpStatus,
  readiness,
  worker,
  recordedAt = new Date().toISOString(),
}) {
  return {
    environment,
    projectRef,
    releaseSha,
    schemaVersion,
    recordedAt,
    readinessHttpStatus,
    workerHttpStatus,
    readiness,
    worker,
  };
}

export function validateDeploymentHealthEvidence(evidence, {
  now = Date.now(),
  expectedEnvironment,
  expectedProjectRef,
  expectedReleaseSha,
  expectedSchemaVersion,
} = {}) {
  const errors = [];
  const add = (condition, code) => {
    if (!condition) errors.push(code);
  };
  const recordedAt = validDate(evidence?.recordedAt);

  add(
    ["staging", "production"].includes(evidence?.environment)
      && evidence?.environment === expectedEnvironment,
    "HEALTH_ENVIRONMENT_MISMATCH",
  );
  add(
    /^[a-z0-9]{20}$/u.test(evidence?.projectRef || "")
      && evidence?.projectRef === expectedProjectRef,
    "HEALTH_PROJECT_MISMATCH",
  );
  add(evidence?.releaseSha === expectedReleaseSha, "HEALTH_RELEASE_MISMATCH");
  add(evidence?.schemaVersion === expectedSchemaVersion, "HEALTH_SCHEMA_MISMATCH");
  add(
    recordedAt !== null
      && recordedAt <= now + FUTURE_TOLERANCE_MS
      && now - recordedAt <= HEALTH_EVIDENCE_MAX_AGE_MS,
    "HEALTH_EVIDENCE_EXPIRED",
  );
  add(
    Number.isInteger(evidence?.readinessHttpStatus)
      && evidence.readinessHttpStatus >= 200
      && evidence.readinessHttpStatus < 300,
    "READINESS_HTTP_FAILED",
  );
  add(
    Number.isInteger(evidence?.workerHttpStatus)
      && evidence.workerHttpStatus >= 200
      && evidence.workerHttpStatus < 300,
    "WORKER_HTTP_FAILED",
  );

  const health = validateDeploymentHealth({
    readiness: evidence?.readiness,
    worker: evidence?.worker,
    expectedReleaseSha,
    expectedSchemaVersion,
  });
  errors.push(...health.errors);

  return { ok: errors.length === 0, errors };
}

function validBaseUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      || (url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname));
  } catch {
    return false;
  }
}

async function readJson(url, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({}));
    return { response, payload };
  } finally {
    clearTimeout(timeout);
  }
}

function isMainModule() {
  return process.argv[1]
    && resolve(process.argv[1]) === resolve(
      projectRoot,
      "scripts",
      "verify-deployment-health.mjs",
    );
}

if (isMainModule()) {
  const argumentsList = positionalArgs();
  const evidenceMode = argumentsList.includes("--evidence");
  const baseUrlArgument = argumentsList.find(argument => !argument.startsWith("--"));
  const baseUrl = String(
    baseUrlArgument || process.env.DEPLOYMENT_BASE_URL || "",
  ).replace(/\/+$/u, "");
  const expectedReleaseSha = String(
    process.env.EXPECTED_RELEASE_SHA || "",
  ).trim();
  const expectedSchemaVersion = String(
    process.env.EXPECTED_SCHEMA_VERSION || "",
  ).trim();
  const timeoutMs = Math.min(
    30000,
    Math.max(1000, Number(process.env.DEPLOYMENT_HEALTH_TIMEOUT_MS || 5000)),
  );
  const deploymentEnvironment = String(
    process.env.DEPLOYMENT_ENVIRONMENT || "",
  ).trim();
  const deploymentProjectRef = String(
    process.env.DEPLOYMENT_PROJECT_REF || "",
  ).trim();

  if (
    !validBaseUrl(baseUrl)
    || !/^[0-9a-f]{7,64}$/iu.test(expectedReleaseSha)
    || !/^\d{14}$/u.test(expectedSchemaVersion)
    || (evidenceMode && !["staging", "production"].includes(deploymentEnvironment))
    || (evidenceMode && !/^[a-z0-9]{20}$/u.test(deploymentProjectRef))
  ) {
    console.error(JSON.stringify({
      ok: false,
      errors: ["INVALID_DEPLOYMENT_HEALTH_CONFIGURATION"],
    }));
    process.exitCode = 1;
  } else {
    try {
      const [readinessResult, workerResult] = await Promise.all([
        readJson(`${baseUrl}/api/health/ready`, timeoutMs),
        readJson(`${baseUrl}/api/health/worker`, timeoutMs),
      ]);
      const result = validateDeploymentHealth({
        readiness: readinessResult.payload,
        worker: workerResult.payload,
        expectedReleaseSha,
        expectedSchemaVersion,
      });
      if (!readinessResult.response.ok) result.errors.unshift("READINESS_HTTP_FAILED");
      if (!workerResult.response.ok) result.errors.unshift("WORKER_HTTP_FAILED");
      result.ok = result.errors.length === 0;
      const output = evidenceMode
        ? createDeploymentHealthEvidence({
            environment: deploymentEnvironment,
            projectRef: deploymentProjectRef,
            releaseSha: expectedReleaseSha,
            schemaVersion: expectedSchemaVersion,
            readinessHttpStatus: readinessResult.response.status,
            workerHttpStatus: workerResult.response.status,
            readiness: readinessResult.payload,
            worker: workerResult.payload,
          })
        : result;
      console.log(JSON.stringify(output, null, 2));
      if (!result.ok) process.exitCode = 1;
    } catch (error) {
      console.error(JSON.stringify({
        ok: false,
        errors: ["DEPLOYMENT_HEALTH_UNREACHABLE"],
        message: error instanceof Error ? error.message : String(error),
      }));
      process.exitCode = 1;
    }
  }
}
