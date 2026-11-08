/** Explicit offline schema operator. Parent owns admission, backups and process/container locks. */
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const ID = "34bcd68236c945dcaa6c181b1d505867", DATABASE = `ido_mobile_candidate_${ID}`;
const TARGET = "0117_designer_session_candidate";
const TABLES = new Set(["ai_designer_sessions", "ai_designer_allowances", "ai_designer_turns", "ai_designer_generations"]);
const hash = value => createHash("sha256").update(value).digest("hex");
const requireValue = condition => { if (!condition) throw Error("DESIGNER_SCHEMA_OPERATION_INVALID"); };

export function parseDesignerSchemaFrame(raw) {
  requireValue(Buffer.isBuffer(raw) && raw.length > 0 && raw.length <= 1024);
  const value = JSON.parse(raw.toString("ascii")), names = ["databasePassword", "executionId", "format"];
  requireValue(value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join(",") === names.join(",")
    && value.executionId === ID && value.format === "ido-ai-schema-input-v1"
    && typeof value.databasePassword === "string" && /^[a-f0-9]{64}$/u.test(value.databasePassword)
    && raw.equals(Buffer.from(JSON.stringify(Object.fromEntries(names.map(name => [name, value[name]]))) + "\n", "ascii")));
  return value.databasePassword;
}
async function password() {
  const parts = []; let length = 0;
  const timer = setTimeout(() => process.stdin.destroy(Error("DESIGNER_SCHEMA_INPUT_TIMEOUT")), 8000);
  try {
    for await (const part of process.stdin) { length += part.length; requireValue(length <= 1024); parts.push(part); }
    const raw = Buffer.concat(parts);
    try { return parseDesignerSchemaFrame(raw); } finally { raw.fill(0); }
  } finally { clearTimeout(timer); for (const part of parts) part.fill(0); }
}

/** Only table/sequence names, counts and digests leave the process, never business row contents. */
export async function designerDatabaseSnapshot(database, expectedDatabaseName) {
  return database.run(async transaction => {
    await transaction.query("set transaction isolation level repeatable read, read only");
    await transaction.query("set local statement_timeout='60s'; set local lock_timeout='5s'; set local search_path=public,pg_catalog");
    const target = (await transaction.query("select current_database() as name,current_setting('server_version_num') as version")).rows[0];
    requireValue(target?.name === expectedDatabaseName && target.version === "160015");
    const relations = (await transaction.query("select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') order by c.relname")).rows;
    requireValue(relations.length > 0 && relations.length <= 512);
    const full = [], baseline = [];
    async function fingerprint(name, filter = "") {
      const row = (await transaction.query(`select count(*)::int as rows,
        encode(sha256(convert_to(coalesce(string_agg(fingerprint,'' order by fingerprint),''),'UTF8')),'hex') as sha256
        from (select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') as fingerprint from public."${name}" t ${filter}) hashes`)).rows[0];
      requireValue(row && Number.isInteger(row.rows) && /^[a-f0-9]{64}$/u.test(row.sha256));
      return { name, ...row };
    }
    for (const { relname } of relations) {
      requireValue(/^[a-z_][a-z0-9_]{0,62}$/u.test(relname));
      const entry = await fingerprint(relname); full.push(entry);
      if (TABLES.has(relname)) continue;
      baseline.push(relname === "app_schema_migrations" ? await fingerprint(relname, `where id <> '${TARGET}'`) : entry);
    }
    const sequences = [];
    for (const { relname } of (await transaction.query("select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='S' order by c.relname")).rows) {
      requireValue(/^[a-z_][a-z0-9_]{0,62}$/u.test(relname));
      const row = (await transaction.query(`select last_value::text, is_called from public."${relname}"`)).rows[0];
      sequences.push({ name: relname, ...row });
    }
    const bundle = tables => ({ tables, sequences, sha256: hash(JSON.stringify({ tables, sequences })) });
    return { format: "ido-designer-database-fingerprint-v1", executionId: ID, full: bundle(full), baseline: bundle(baseline) };
  });
}

async function main() {
  let database;
  try {
    const args = process.argv.slice(2);
    requireValue(args.length === 1 && args[0] === "--plan"
      || args.length === 3 && ["--snapshot", "--inspect", "--rehearse", "--apply", "--rollback"].includes(args[0])
        && args[1] === "--expected-plan" && /^[a-f0-9]{64}$/u.test(args[2]));
    const { designerAppUpgradePlan, inspectDesignerAppUpgrade, runDesignerAppUpgrade, rollbackDesignerAppUpgrade } = await import("/app/server/candidates/designer-app-upgrade.ts");
    const plan = designerAppUpgradePlan();
    let result;
    if (args[0] === "--plan") result = { status: "designer-schema-plan", planSha256: plan.planSha256,
      sourceSchema: plan.sourceSchema, targetSchema: plan.targetSchema, sourceCount: plan.source.length,
      targetCount: plan.target.length, additions: plan.additions, rollback: plan.rollback };
    else {
      requireValue(args[2] === plan.planSha256);
      const { createPostgresDatabase } = await import("/app/server/storage/postgres/database.ts");
      database = createPostgresDatabase({ connectionString: `postgresql://postgres:${await password()}@127.0.0.1:5432/${DATABASE}`,
        maxConnections: 1, connectionTimeoutMs: 5000, applicationName: "ido-designer-schema-operator" });
      const identity = (await database.query("select current_database() as name,current_user as role,current_setting('server_version_num') as version")).rows[0];
      requireValue(identity?.name === DATABASE && identity.role === "postgres" && identity.version === "160015");
      const options = { expectedPlanSha256: args[2] };
      result = args[0] === "--snapshot" ? await designerDatabaseSnapshot(database, DATABASE)
        : args[0] === "--inspect" ? await inspectDesignerAppUpgrade(database)
          : args[0] === "--rollback" ? await rollbackDesignerAppUpgrade(database, options)
            : await runDesignerAppUpgrade(database, { ...options, mode: args[0].slice(2) });
    }
    if (database) { await database.close(); database = undefined; }
    process.stdout.write(JSON.stringify(result) + "\n");
  } catch (error) {
    if (database) { try { await database.close(); } catch { /* Report failure, never claim successful cleanup. */ } }
    const code = typeof error?.code === "string" && /^DESIGNER_UPGRADE_[A-Z_]{1,80}$/u.test(error.code)
      ? error.code : "DESIGNER_SCHEMA_OPERATION_FAILED";
    process.stdout.write(JSON.stringify({ status: "designer-schema-stopped", code }) + "\n");
    process.exitCode = 1;
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
