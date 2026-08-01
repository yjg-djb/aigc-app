import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe,expect,it } from "vitest";

const migration=readFileSync(resolve(
  process.cwd(),
  "supabase/migrations/20260801030316_add_platform_alert_delivery_operations_v1.sql",
),"utf8");

describe("platform alert-delivery operations migration",() => {
  it("exposes bounded privacy-minimized read models only to service role",() => {
    expect(migration).toContain("get_platform_alert_delivery_overview_v1");
    expect(migration).toContain("list_platform_alert_delivery_jobs_v1");
    expect(migration).toContain("get_platform_alert_delivery_job_v1");
    expect(migration).toContain("list_platform_alert_delivery_attempts_v1");
    expect(migration).toContain("security invoker");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toMatch(/revoke all on function public\.list_platform_alert_delivery_jobs_v1[\s\S]*from public, anon, authenticated, service_role/iu);
    expect(migration).toMatch(/grant execute on function public\.list_platform_alert_delivery_jobs_v1[\s\S]*to service_role/iu);
    expect(migration).not.toMatch(/security\s+definer/iu);
    expect(migration).not.toMatch(/target_url|webhook_url|error_message|response_body|password|secret_value/iu);
    expect(migration).toContain("attempt.delivery_reference_sha256 is not null");
    expect(migration).toMatch(/returns table \(\s*attempt_id bigint,[\s\S]*has_delivery_reference boolean,[\s\S]*attempted_at timestamptz\s*\)/iu);
  });

  it("guards manual recovery with version, state, provider and attempt limits",() => {
    expect(migration).toContain("requeue_platform_alert_delivery_job_v1");
    expect(migration).toContain("v_current.status <> 'dead_letter'");
    expect(migration).toContain("v_current.updated_at is distinct from p_expected_updated_at");
    expect(migration).toContain("v_current.provider_code is distinct from p_expected_provider_code");
    expect(migration).toContain("ALERT_DELIVERY_ATTEMPT_LIMIT_REACHED");
    expect(migration).toContain("pg_advisory_xact_lock");
    expect(migration).toContain("observability.alert_delivery.requeue");
    expect(migration).toContain("platform.observability.manage");
    expect(migration).toContain("insert into public.platform_admin_audit_events");
    expect(migration).toContain("'recoveryMode', 'same_provider'");
  });

  it("uses stable status and attempt cursors instead of unbounded offset reads",() => {
    expect(migration).toContain("job.updated_at < p_before_at");
    expect(migration).toContain("job.id < p_before_id");
    expect(migration).toContain("attempt.attempted_at < p_before_at");
    expect(migration).toContain("attempt.id < p_before_id");
    expect(migration).toContain("p_limit not between 1 and 51");
  });
});
