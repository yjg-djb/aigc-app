import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe,expect,it } from "vitest";

const migration=readFileSync(resolve(process.cwd(),"supabase/migrations/20260731163743_add_atomic_policy_enforcement_writes_v2.sql"),"utf8");
const batchReview=migration.split("function public.review_product_versions_batch_idempotent_v2")[1].split("create or replace function public.upsert_content_publication_idempotent_v2")[0];
const contentWrite=migration.split("function public.upsert_content_publication_idempotent_v2")[1].split("revoke all on function")[0];

describe("atomic policy enforcement write migration",() => {
  it("serializes governance changes against business policy decisions with one shared lock key",() => {
    expect(migration).toMatch(/lock_policy_governance_mutation_v2[\s\S]+pg_advisory_xact_lock\([\s\S]+hashtextextended\('policy-enforcement-v2',0\)/i);
    expect(migration).toMatch(/brand_registry_policy_write_lock_v2[\s\S]+ip_license_policy_write_lock_v2[\s\S]+sensitive_rule_policy_write_lock_v2/i);
    expect(migration.match(/pg_advisory_xact_lock_shared\([\s\S]{0,120}hashtextextended\('policy-enforcement-v2',0\)/gi)?.length).toBeGreaterThanOrEqual(4);
  });

  it("asserts the complete policy snapshot and current rights before every governed write",() => {
    expect(migration).toMatch(/POLICY_SNAPSHOT_CHANGED[\s\S]+SENSITIVE_POLICY_BLOCKED/i);
    for (const name of [
      "create_merchant_product_idempotent_v2","update_merchant_product_idempotent_v2",
      "review_product_version_v2","upsert_content_publication_idempotent_v2",
    ]) {
      const section=migration.split(`function public.${name}`)[1];
      expect(section).toContain("assert_sensitive_policy_snapshot_v2");
    }
    expect(migration).toMatch(/function public\.review_product_version_v2[\s\S]+assert_product_rights_v2/i);
  });

  it("checks replays first, orders batch work, strips transient text, and rethrows unknown database failures",() => {
    expect(batchReview.indexOf("if found then")).toBeLessThan(batchReview.indexOf("pg_advisory_xact_lock_shared"));
    expect(batchReview).toMatch(/jsonb_build_object\([\s\S]+product_id[\s\S]+review_version_id[\s\S]+into v_safe_items/i);
    expect(batchReview).toMatch(/order by items\.value->>'product_id'[\s\S]+perform public\.review_product_version_v2/i);
    expect(batchReview).toMatch(/if sqlerrm not in[\s\S]+then\s+raise;/i);
    const persistedInput=batchReview.slice(batchReview.indexOf("select jsonb_agg"),batchReview.indexOf("insert into public.platform_admin_batch_actions"));
    expect(persistedInput).not.toMatch(/normalized_policy_text|policy_rule_ids|policy_version/i);
  });

  it("keeps content idempotency ahead of policy assertion and stores an immutable summary without policy text",() => {
    expect(contentWrite.indexOf("if found then")).toBeLessThan(contentWrite.indexOf("assert_sensitive_policy_snapshot_v2"));
    expect(contentWrite).toMatch(/publication_policy_version=v_policy\.policy_version[\s\S]+policy_version,policy_matched_count,policy_rule_ids_truncated/i);
    const eventInsert=contentWrite.slice(contentWrite.indexOf("insert into public.content_publication_events"));
    expect(eventInsert).not.toMatch(/normalized_policy_text/);
    expect(eventInsert).toMatch(/request_fingerprint[\s\S]+policy_version[\s\S]+policy_matched_count[\s\S]+policy_rule_ids_truncated/i);
  });

  it("uses invoker security, an empty search path, server-only grants, and low-lock constraint validation",() => {
    expect(migration).not.toMatch(/security definer/i);
    expect(migration.match(/security invoker/g)?.length).toBeGreaterThanOrEqual(10);
    expect(migration.match(/set search_path = ''/g)?.length).toBeGreaterThanOrEqual(10);
    expect(migration).toMatch(/revoke all on function[\s\S]+from public,anon,authenticated,service_role[\s\S]+grant execute on function[\s\S]+to service_role/i);
    expect(migration).not.toMatch(/grant execute[\s\S]+to (?:anon|authenticated)/i);
    expect(migration.match(/not valid;/g)).toHaveLength(3);
    expect(migration.match(/validate constraint/g)).toHaveLength(3);
  });
});
