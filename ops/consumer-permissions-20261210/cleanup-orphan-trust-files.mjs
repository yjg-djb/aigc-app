#!/usr/bin/env node
/**
 * Runnable maintenance entry point to purge expired orphaned private credential files
 * (trust_private_files) and expired after-sale staged evidence (after_sale_staged_evidence).
 *
 * Supports both ordinary DATABASE_URL mode and restricted MANAGEMENT_OPERATIONS_DATABASE_URL_FILE mode.
 */
import { readFileSync } from "node:fs";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { cleanupOrphanTrustFiles } from "../../server/storage/postgres/trust-governance-repository.ts";

function parseArgs(argv) {
  let olderThanHours = 24;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--older-than-hours" && argv[i + 1] !== undefined) {
      olderThanHours = Number(argv[++i]);
    }
  }
  if (!Number.isFinite(olderThanHours) || olderThanHours < 0 || olderThanHours > 24 * 365) {
    throw new Error("INVALID_OLDER_THAN_HOURS");
  }
  return { olderThanHours: Math.floor(olderThanHours) };
}

function resolveConnectionString(env) {
  const urlFile = String(env.TRUST_CLEANUP_DATABASE_URL_FILE || env.MANAGEMENT_OPERATIONS_DATABASE_URL_FILE || "").trim();
  if (urlFile) {
    return { connectionString: readFileSync(urlFile, "utf8").trim(), restricted: true };
  }
  const directUrl = String(env.DATABASE_URL || "").trim();
  if (directUrl) {
    return { connectionString: directUrl, restricted: env.MANAGEMENT_STORE_RUNTIME === "restricted-v1" };
  }
  throw new Error("TRUST_CLEANUP_DATABASE_URL_REQUIRED");
}

async function main() {
  const { olderThanHours } = parseArgs(process.argv.slice(2));
  const { connectionString, restricted } = resolveConnectionString(process.env);
  const database = createPostgresDatabase({
    connectionString,
    applicationName: "ido-trust-orphan-cleanup",
    maxConnections: 2,
  });
  try {
    const removedTrustFiles = await cleanupOrphanTrustFiles(database, olderThanHours, restricted);
    let removedStagedEvidence = 0;
    if (!restricted) {
      const hasStaged = (await database.query("select to_regclass('public.after_sale_staged_evidence') is not null as ok")).rows[0]?.ok === true;
      if (hasStaged) {
        const res = await database.query("delete from public.after_sale_staged_evidence where expires_at <= now()");
        removedStagedEvidence = Number(res.rowCount ?? 0);
      }
    }
    console.log(JSON.stringify({
      ok: true,
      mode: restricted ? "restricted" : "ordinary",
      olderThanHours,
      removedTrustFiles,
      removedStagedEvidence,
    }));
  } finally {
    await database.close();
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
