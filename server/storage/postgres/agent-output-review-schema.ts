import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { agentAppRuntimeMigrations } from "../../candidates/agent-app-migrations.ts";
import { agentAppError } from "../../context/agent-app-task.ts";
import { experienceRuntimeInstalled } from "./ai-experience-runtime-schema.ts";

export const outputReviewSql = readFileSync(new URL("./agent-output-review.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
export const outputReviewChecksum = createHash("sha256").update(outputReviewSql).digest("hex");
/** The one statement ai-experience-runtime.sql (0148) rewrites in the guard after output review recorded its baseline.
 * Without accepting exactly this rewrite every 0148 host refused to start (AI_OUTPUT_REVIEW_SCHEMA_REQUIRED, 2026-11-07). */
export const EXPERIENCE_GUARD_REWRITE = Object.freeze({
  before: "NEW.undelivered_policy:=route.undelivered_policy;",
  after: "NEW.undelivered_policy:=case when exists(select 1 from ai_experience_runtime.reservations where generation_id=NEW.generation_id) then 'release_undelivered_v1' else route.undelivered_policy end;",
});
const occurrences = (text: string, part: string) => text.split(part).length - 1;
const digest = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
/** The guard is the recorded baseline, or that exact baseline with only the experience-runtime rewrite and that runtime installed. */
async function guardMatchesBaseline(tx: QueryExecutor): Promise<boolean> {
  const rows = (await tx.query<{ installed: string; source: string }>(`select b.installed_sha256 installed,p.prosrc source
    from output_review.guard_baseline b join pg_proc p on p.oid='guard_agent_app_failure()'::regprocedure where b.name='guard_agent_app_failure'`)).rows;
  if (rows.length !== 1 || typeof rows[0]?.source !== "string") return false;
  const { installed, source } = rows[0];
  if (digest(source) === installed) return true;
  if (occurrences(source, EXPERIENCE_GUARD_REWRITE.after) !== 1 || occurrences(source, EXPERIENCE_GUARD_REWRITE.before) !== 0
    || digest(source.split(EXPERIENCE_GUARD_REWRITE.after).join(EXPERIENCE_GUARD_REWRITE.before)) !== installed) return false;
  try { return await experienceRuntimeInstalled(tx); } catch { return false; }
}
export async function verifyOutputReviewSchema(tx: QueryExecutor): Promise<void> {
  const version = (await tx.query<{ version: number; checksum: string }>("select version,checksum from output_review.schema_version")).rows;
  if (version.length !== 1 || version[0]?.version !== 1 || version[0].checksum !== outputReviewChecksum)
    throw agentAppError("AI_OUTPUT_REVIEW_SCHEMA_REQUIRED", 503);
  const proof = (await tx.query<{ valid: boolean }>(`select
    exists(select 1 from pg_trigger where tgrelid='ai_agent_app_failures'::regclass and tgname='agent_app_failure_guard' and tgenabled='O'
      and tgfoid='guard_agent_app_failure()'::regprocedure)
    and position('output_review.valid_failure(NEW)' in pg_get_functiondef('guard_agent_app_failure()'::regprocedure))>0
    and exists(select 1 from pg_constraint where conrelid='ai_agent_app_failures'::regclass and conname='ai_agent_app_failures_reason_check'
      and convalidated and contype='c' and regexp_replace(pg_get_constraintdef(oid),'[[:space:]]','','g')=
        'CHECK((reason=ANY(ARRAY[''upstream_failed''::text,''partial_result''::text,''content_rejected''::text,''review_unavailable''::text])))')
    and exists(select 1 from pg_trigger where tgrelid='output_review.recoveries'::regclass and tgname='output_review_recovery_immutable'
      and tgenabled='O' and tgfoid='output_review.immutable()'::regprocedure)
    and exists(select 1 from pg_trigger where tgrelid='output_review.guard_baseline'::regclass and tgname='output_review_baseline_immutable'
      and tgenabled='O' and tgfoid='output_review.immutable()'::regprocedure) valid`)).rows[0];
  if (proof?.valid !== true || !(await guardMatchesBaseline(tx))) throw agentAppError("AI_OUTPUT_REVIEW_SCHEMA_REQUIRED", 503);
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
