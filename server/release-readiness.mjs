import {
  APP_RELEASE_SHA,
  APP_SCHEMA_VERSION,
  configured,
} from "./config.mjs";
import { supabaseRpc } from "./repositories/data.mjs";

export function evaluateReleaseReadiness({
  runtime,
  releaseSha = APP_RELEASE_SHA,
  expectedSchemaVersion = APP_SCHEMA_VERSION,
  databaseSchemaVersion = null,
  schemaProbeFailed = false,
}) {
  const reasons = [];
  if (!runtime.ready) reasons.push(`runtime_${runtime.status}`);

  let schemaCompatible = null;
  if (expectedSchemaVersion) {
    schemaCompatible = !schemaProbeFailed
      && databaseSchemaVersion === expectedSchemaVersion;
    if (schemaProbeFailed) reasons.push("schema_probe_failed");
    else if (!schemaCompatible) reasons.push("schema_version_mismatch");
  }

  const ok = runtime.ready && reasons.length === 0;
  return {
    ok,
    status: ok
      ? "ready"
      : schemaProbeFailed
        ? "schema_probe_failed"
        : schemaCompatible === false
          ? "schema_version_mismatch"
          : runtime.status,
    inFlightRequests: runtime.inFlightRequests,
    releaseSha: releaseSha || null,
    expectedSchemaVersion: expectedSchemaVersion || null,
    databaseSchemaVersion: databaseSchemaVersion || null,
    schemaCompatible,
    reasons,
  };
}

export async function getReleaseReadiness(runtime) {
  if (!configured.database || !APP_SCHEMA_VERSION) {
    return evaluateReleaseReadiness({
      runtime,
      databaseSchemaVersion: configured.database ? null : APP_SCHEMA_VERSION || null,
    });
  }

  try {
    const databaseSchemaVersion = await supabaseRpc(
      "get_app_schema_version",
      {},
    );
    return evaluateReleaseReadiness({ runtime, databaseSchemaVersion });
  } catch {
    return evaluateReleaseReadiness({
      runtime,
      schemaProbeFailed: true,
    });
  }
}
