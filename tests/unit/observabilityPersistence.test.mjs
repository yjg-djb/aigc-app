import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = path.resolve(
  process.cwd(),
  "supabase/migrations/20260731043158_add_persistent_observability_slo_alerts.sql",
);

describe("persistent observability migration", () => {
  it("keeps telemetry and alert evidence server-only and privacy-minimized", () => {
    const migration = readFileSync(migrationPath, "utf8");

    expect(migration).toContain(
      "create table if not exists public.experience_metric_events",
    );
    expect(migration).toContain(
      "create table if not exists public.platform_observability_alert_events",
    );
    expect(migration).toContain(
      "alter table public.experience_metric_events enable row level security",
    );
    expect(migration).toContain(
      "revoke all on public.experience_metric_events",
    );
    expect(migration).toContain(
      "grant select, insert, delete on public.experience_metric_events",
    );
    expect(migration).toContain("to service_role");
    expect(migration).not.toMatch(
      /grant\s+(select|insert|update|delete|all)[\s\S]+to\s+(anon|authenticated)/i,
    );
    expect(migration).not.toMatch(
      /\b(account_id|user_id|raw_url|error_message|prompt|asset_url)\b\s+text/i,
    );
  });

  it("aggregates in Postgres, scopes deployments, and bounds retention", () => {
    const migration = readFileSync(migrationPath, "utf8");

    expect(migration).toContain(
      "get_experience_observability_rollup_for_scope",
    );
    expect(migration).toContain("percentile_disc(0.75)");
    expect(migration).toContain("percentile_disc(0.95)");
    expect(migration).toContain(
      "event.deployment_scope = p_deployment_scope",
    );
    expect(migration).toContain("cleanup_observability_events");
    expect(migration).toContain("for update skip locked");
    expect(migration).toContain("ido-cleanup-observability-events");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain("security invoker");
  });
});
