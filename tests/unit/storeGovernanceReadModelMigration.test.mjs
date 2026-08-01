import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe,expect,it } from "vitest";

const migration=readFileSync(
  resolve(process.cwd(),"supabase/migrations/20260731134254_add_platform_store_governance_read_models_v1.sql"),
  "utf8",
);

describe("platform store-governance database read models",() => {
  it("uses a versioned invoker queue RPC with keyset pagination and no raw application payload",() => {
    const queue=migration.split("create or replace function public.get_platform_store_governance_detail_v1")[0];
    expect(queue).toMatch(/function public\.list_platform_store_governance_v1\([\s\S]+p_status text[\s\S]+p_qualification text[\s\S]+p_before_at timestamptz[\s\S]+p_before_id uuid[\s\S]+p_limit integer/i);
    expect(queue).toMatch(/stable\s+security invoker\s+set search_path = ''/i);
    expect(queue).toMatch(/store\.updated_at < p_before_at[\s\S]+store\.updated_at=p_before_at and store\.id < p_before_id/i);
    expect(queue).toMatch(/order by candidate\.updated_at desc,candidate\.id desc\s+limit p_limit/i);
    expect(queue).not.toMatch(/\boffset\b|owner_id|reviewed_by|qualification_updated_by|application_summary|select\s+\*/i);
  });

  it("computes qualification queues in the database and adds matching indexes",() => {
    expect(migration).toMatch(/when store\.qualification_expires_at is null then 'missing'[\s\S]+when store\.qualification_expires_at <= now\(\) then 'expired'[\s\S]+interval '30 days'[\s\S]+else 'current'/i);
    expect(migration).toMatch(/stores_platform_governance_queue_v1_idx[\s\S]+\(status,updated_at desc,id desc\)/i);
    expect(migration).toMatch(/stores_platform_qualification_expiry_v1_idx[\s\S]+qualification_expires_at,updated_at desc,id desc/i);
    expect(migration).toMatch(/stores_platform_qualification_missing_v1_idx[\s\S]+qualification_expires_at is null/i);
  });

  it("limits sensitive application data to a fixed single-store detail projection",() => {
    const detail=migration.split("create or replace function public.get_platform_store_governance_detail_v1")[1]
      .split("create or replace function public.list_platform_store_governance_events_v1")[0];
    expect(detail).toMatch(/application_summary jsonb[\s\S]+jsonb_build_object\([\s\S]+'entity_type'[\s\S]+'entity_name'[\s\S]+'contact_name'[\s\S]+'contact_phone'[\s\S]+'product_categories'/i);
    expect(detail).not.toMatch(/owner_id|reviewed_by|qualification_updated_by|agreement_version|qualification_url|fulfillment_note|select\s+\*/i);
  });

  it("paginates one store's history and omits actor, source key and metadata",() => {
    const history=migration.split("create or replace function public.list_platform_store_governance_events_v1")[1]
      .split("revoke all on function")[0];
    expect(history).toMatch(/event\.store_id=p_store_id[\s\S]+event\.created_at < p_before_at[\s\S]+event\.id < p_before_id[\s\S]+order by event\.created_at desc,event\.id desc/i);
    expect(history).not.toMatch(/actor_id|source_event_key|metadata|select\s+\*/i);
    expect(migration).toMatch(/store_governance_events_store_keyset_v1_idx[\s\S]+\(store_id,created_at desc,id desc\)/i);
  });

  it("keeps every read function server-only with explicit execution grants",() => {
    expect(migration).toMatch(/revoke all on function public\.list_platform_store_governance_v1\([\s\S]+public\.get_platform_store_governance_detail_v1\(uuid\)[\s\S]+public\.list_platform_store_governance_events_v1\([\s\S]+from public,anon,authenticated,service_role/i);
    expect(migration).toMatch(/grant execute on function public\.list_platform_store_governance_v1\([\s\S]+to service_role/i);
  });
});
