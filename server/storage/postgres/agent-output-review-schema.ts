import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { agentAppRuntimeMigrations } from "../../candidates/agent-app-migrations.ts";
import { agentAppError } from "../../context/agent-app-task.ts";

export const outputReviewSql = readFileSync(new URL("./agent-output-review.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
export const outputReviewChecksum = createHash("sha256").update(outputReviewSql).digest("hex");
export async function verifyOutputReviewSchema(tx: QueryExecutor): Promise<void> {
  const version = (await tx.query<{ version: number; checksum: string }>("select version,checksum from output_review.schema_version")).rows;
  if (version.length !== 1 || version[0]?.version !== 1 || version[0].checksum !== outputReviewChecksum)
    throw agentAppError("AI_OUTPUT_REVIEW_SCHEMA_REQUIRED", 503);
  const proof = (await tx.query<{ valid: boolean }>(`select
    exists(select 1 from pg_trigger where tgrelid='ai_agent_app_failures'::regclass and tgname='agent_app_failure_guard' and tgenabled='O'
      and tgfoid='guard_agent_app_failure()'::regprocedure)
    and position('output_review.valid_failure(NEW)' in pg_get_functiondef('guard_agent_app_failure()'::regprocedure))>0
    and exists(select 1 from output_review.guard_baseline b join pg_proc p on p.oid='guard_agent_app_failure()'::regprocedure
      where b.name='guard_agent_app_failure' and b.installed_sha256=encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'))
    and exists(select 1 from pg_constraint where conrelid='ai_agent_app_failures'::regclass and conname='ai_agent_app_failures_reason_check'
      and convalidated and contype='c' and regexp_replace(pg_get_constraintdef(oid),'[[:space:]]','','g')=
        'CHECK((reason=ANY(ARRAY[''upstream_failed''::text,''partial_result''::text,''content_rejected''::text,''review_unavailable''::text])))')
    and exists(select 1 from pg_trigger where tgrelid='output_review.recoveries'::regclass and tgname='output_review_recovery_immutable'
      and tgenabled='O' and tgfoid='output_review.immutable()'::regprocedure)
    and exists(select 1 from pg_trigger where tgrelid='output_review.guard_baseline'::regclass and tgname='output_review_baseline_immutable'
      and tgenabled='O' and tgfoid='output_review.immutable()'::regprocedure) valid`)).rows[0];
  if (proof?.valid !== true) throw agentAppError("AI_OUTPUT_REVIEW_SCHEMA_REQUIRED", 503);
  const expected = new Map([...outputReviewSql.matchAll(/create function output_review\.(\w+)\([\s\S]*? as \$\$([\s\S]*?)\$\$;/gu)].map(m => [m[1], m[2]]));
  const actual = (await tx.query<{ name: string; body: string; definer: boolean }>("select p.proname name,p.prosrc body,p.prosecdef definer from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='output_review' order by p.proname")).rows;
  if (expected.size !== 2 || actual.length !== expected.size || actual.some(r => r.definer || expected.get(r.name) !== r.body))
    throw agentAppError("AI_OUTPUT_REVIEW_SCHEMA_REQUIRED", 503);
}
/** Explicit maintenance operation only; startup never installs DDL or repairs historical tasks. */
export async function installOutputReviewSchema(database: Database): Promise<void> {
  await database.run(async tx => {
    await tx.query("set local lock_timeout='5s'; set local statement_timeout='30s'; set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1908202608]);
    const installed = new Map((await tx.query<{ id: string; checksum: string }>("select id,checksum from app_schema_migrations")).rows.map(r => [r.id, r.checksum]));
    if (agentAppRuntimeMigrations.some(m => installed.get(m.id) !== m.checksum)) throw agentAppError("AI_OUTPUT_REVIEW_BASELINE_REQUIRED", 503);
    if ((await tx.query<{ present: boolean }>("select to_regnamespace('output_review') is not null present")).rows[0]?.present) {
      await verifyOutputReviewSchema(tx); return;
    }
    await tx.query(outputReviewSql);
    await tx.query("insert into output_review.schema_version values(1,$1)", [outputReviewChecksum]);
    await verifyOutputReviewSchema(tx);
  });
}
