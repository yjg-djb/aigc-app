import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe,expect,it } from "vitest";

const migration=readFileSync(resolve(process.cwd(),"supabase/migrations/20260731170548_add_atomic_comment_and_ai_admission_v3.sql"),"utf8");
const commentWrite=migration.split("function public.create_content_comment_idempotent_v2")[1].split("create or replace function public.validate_atomic_ai_safety_event_v3")[0];
const newAdmission=migration.split("function public.admit_new_ai_generation_job_v3")[1].split("create or replace function public.admit_retry_ai_generation_job_v3")[0];
const retryAdmission=migration.split("function public.admit_retry_ai_generation_job_v3")[1].split("create or replace function public.retry_ai_generation_from_task_idempotent_v2")[0];
const operatorRetry=migration.split("function public.retry_ai_generation_from_task_idempotent_v2")[1].split("revoke all on function")[0];

describe("atomic comment and AI admission migration",() => {
  it("replays comments before taking the shared policy lock and persists only a policy summary",() => {
    expect(commentWrite.indexOf("if found then")).toBeLessThan(commentWrite.indexOf("assert_sensitive_policy_snapshot_v2"));
    expect(commentWrite).toMatch(/assert_sensitive_policy_snapshot_v2[\s\S]+insert into public\.content_comments[\s\S]+insert into public\.content_interaction_events/i);
    expect(commentWrite).toMatch(/policy_version[\s\S]+policy_matched_count[\s\S]+policy_rule_ids_truncated/i);
    const eventInsert=commentWrite.slice(commentWrite.indexOf("insert into public.content_interaction_events"));
    expect(eventInsert).not.toMatch(/normalized_policy_text|p_body/);
  });

  it("binds AI safety evidence, job admission and credit reservation to one transaction",() => {
    expect(newAdmission).toMatch(/get_ai_generation|select job\.\* into v_job[\s\S]+assert_sensitive_policy_snapshot_match_v3/i);
    expect(newAdmission).toMatch(/insert_atomic_ai_safety_event_v3[\s\S]+admit_new_ai_generation_job_v2/i);
    expect(retryAdmission).toMatch(/assert_sensitive_policy_snapshot_match_v3[\s\S]+insert_atomic_ai_safety_event_v3[\s\S]+admit_retry_ai_generation_job_v2/i);
    expect(migration).toMatch(/get_ai_generation_admission_replay_v3[\s\S]+input_fingerprint/i);
  });

  it("keeps operator retry, safety evidence, billing and task resolution in one commit",() => {
    expect(operatorRetry).toMatch(/pg_advisory_xact_lock[\s\S]+source_event_key/i);
    expect(operatorRetry).toMatch(/admit_retry_ai_generation_job_v3[\s\S]+update public\.ai_manual_tasks[\s\S]+insert into public\.ai_operations_events[\s\S]+insert into public\.platform_admin_audit_events/i);
    expect(migration).toMatch(/revoke execute on function[\s\S]+retry_ai_generation_from_task_idempotent\([\s\S]+from service_role/i);
  });

  it("rejects raw or unexpected AI safety fields and never persists normalized policy text",() => {
    expect(migration).toMatch(/p_safety_event-array\[[\s\S]+input_fingerprint[\s\S]+metadata/i);
    expect(migration).toMatch(/p_safety_event->'metadata'-array\[[\s\S]+sensitivePolicyVersion/i);
    expect(migration).toMatch(/jsonb_array_length\(p_safety_event->'rule_ids'\)>200/i);
    const safetyInsert=migration.split("function public.insert_atomic_ai_safety_event_v3")[1].split("create or replace function public.get_ai_generation_admission_replay_v3")[0];
    expect(safetyInsert).not.toMatch(/normalized_policy_text|prompt|history/);
  });

  it("keeps every new function invoker-secured and executable only by service_role",() => {
    expect(migration).not.toMatch(/security definer/i);
    expect(migration.match(/security invoker/g)?.length).toBeGreaterThanOrEqual(8);
    expect(migration.match(/set search_path = ''/g)?.length).toBeGreaterThanOrEqual(8);
    expect(migration).toMatch(/revoke all on function[\s\S]+from public,anon,authenticated,service_role[\s\S]+grant execute on function[\s\S]+to service_role/i);
    expect(migration).not.toMatch(/grant execute[\s\S]+to (?:anon|authenticated)/i);
    expect(migration).toMatch(/not valid;[\s\S]+validate constraint content_comments_policy_summary_v2_check/i);
  });
});
