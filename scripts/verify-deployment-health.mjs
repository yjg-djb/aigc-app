import { resolve } from "node:path";

const projectRoot = resolve(process.cwd());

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
  const baseUrl = String(
    process.argv[2] || process.env.DEPLOYMENT_BASE_URL || "",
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

  if (
    !validBaseUrl(baseUrl)
    || !/^[0-9a-f]{7,64}$/iu.test(expectedReleaseSha)
    || !/^\d{14}$/u.test(expectedSchemaVersion)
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
      console.log(JSON.stringify(result, null, 2));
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
