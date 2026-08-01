import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration=readFileSync(resolve(
  "supabase/migrations/20260801060925_add_privacy_minimized_conversion_funnel_v1.sql",
),"utf8");
const tableDefinition=migration.match(
  /create table if not exists public\.conversion_funnel_events \([\s\S]*?\n\);/u,
)?.[0] || "";

describe("privacy-minimized conversion funnel migration", () => {
  it("keeps the table service-only with RLS and explicit grants", () => {
    expect(migration).toContain("alter table public.conversion_funnel_events enable row level security");
    expect(migration).toMatch(/revoke all on public\.conversion_funnel_events\s+from public, anon, authenticated/iu);
    expect(migration).toMatch(/grant select, insert, delete on public\.conversion_funnel_events\s+to service_role/iu);
    expect(migration).not.toMatch(/grant .+conversion_funnel_events.+to (anon|authenticated)/iu);
  });

  it("rejects identifiers and separates browser from verified outcomes", () => {
    expect(migration).toContain("trust_level in ('client_consented','server_verified')");
    expect(migration).toContain("source_event_hash ~ '^[a-f0-9]{64}$'");
    expect(tableDefinition).not.toMatch(/\b(user_id|product_id|order_id|prompt|raw_url|asset_url|journey_id)\b/iu);
  });

  it("ships bounded rollup and retention functions", () => {
    expect(migration).toContain("record_client_conversion_funnel_batch_v1");
    expect(migration).toContain("record_trusted_conversion_funnel_event_v1");
    expect(migration).toContain("for share");
    expect(migration).toContain("get_conversion_funnel_rollup_for_scope");
    expect(migration).toContain("cleanup_conversion_funnel_events_v1");
    expect(migration).toContain("p_retention_days, 30), 90");
    expect(migration).toContain("ido-cleanup-conversion-funnel-events-v1");
  });
});
