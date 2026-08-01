import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20260801023033_add_platform_alert_delivery_outbox_v1.sql",
);

describe("platform alert delivery outbox migration", () => {
  it("creates a private-by-default transactional outbox and audit trail", () => {
    const migration = readFileSync(migrationPath, "utf8");

    expect(migration).toContain(
      "create table if not exists public.platform_alert_delivery_jobs",
    );
    expect(migration).toContain(
      "create table if not exists public.platform_alert_delivery_attempts",
    );
    expect(migration).toContain(
      "create trigger enqueue_platform_observability_alert_delivery_v1",
    );
    expect(migration).toContain("on conflict (alert_event_id) do nothing");
    expect(migration).toContain(
      "alter table public.platform_alert_delivery_jobs enable row level security",
    );
    expect(migration).toMatch(
      /revoke all on public\.platform_alert_delivery_jobs\s+from public, anon, authenticated, service_role/iu,
    );
    expect(migration).toMatch(
      /grant select, insert, update, delete on public\.platform_alert_delivery_jobs\s+to service_role/iu,
    );
    expect(migration).not.toMatch(
      /grant\s+(?:select|insert|update|delete|all)[\s\S]{0,120}\s+to\s+(?:anon|authenticated)/iu,
    );
  });

  it("claims with leases, shared rate limits and expired-lease recovery", () => {
    const migration = readFileSync(migrationPath, "utf8");

    expect(migration).toContain("claim_platform_alert_delivery_jobs_v1");
    expect(migration).toContain("for update of job skip locked");
    expect(migration).toContain("platform_alert_delivery_rate_windows");
    expect(migration).toContain("p_rate_limit_per_minute");
    expect(migration).toContain("ALERT_DELIVERY_LEASE_EXPIRED");
    expect(migration).toContain("status = 'dead_letter'");
    expect(migration).toContain("30 * pg_catalog.power");
    expect(migration).toContain("delivery_reference_sha256");
    expect(migration).toContain("unique(job_id, attempt_number)");
  });

  it("keeps network calls, targets, secrets and raw errors outside Postgres", () => {
    const migration = readFileSync(migrationPath, "utf8");

    expect(migration).toContain("security invoker");
    expect(migration).toContain("set search_path = ''");
    expect(migration).not.toMatch(/security\s+definer/iu);
    expect(migration).not.toMatch(/pg_net|http_request|target_url|webhook_url/iu);
    expect(migration).not.toMatch(
      /\b(?:secret|password|token|credential|error_message|response_body)\b/iu,
    );
    expect(migration).toContain("last_error_code");
    expect(migration).toContain("cleanup_platform_alert_delivery_v1");
    expect(migration).toContain("ido-cleanup-platform-alert-delivery");
  });
});
