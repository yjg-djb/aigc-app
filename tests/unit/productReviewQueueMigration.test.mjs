import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe,expect,it } from "vitest";

const migration=readFileSync(
  resolve(process.cwd(),"supabase/migrations/20260731131022_add_platform_product_review_queue_read_model_v1.sql"),
  "utf8",
);
const readModel=migration.split("-- Keep the review transition")[0];

describe("platform product-review database read model",() => {
  it("uses a versioned invoker RPC with a fixed keyset and targeted-read contract",() => {
    expect(readModel).toMatch(/function public\.list_platform_product_reviews_v1\([\s\S]+p_status text[\s\S]+p_product_id uuid[\s\S]+p_before_at timestamptz[\s\S]+p_before_id uuid[\s\S]+p_limit integer/i);
    expect(readModel).toMatch(/stable\s+security invoker\s+set search_path = ''/i);
    expect(readModel).toMatch(/product\.updated_at < p_before_at[\s\S]+product\.updated_at=p_before_at and product\.id < p_before_id/i);
    expect(readModel).toMatch(/order by product\.updated_at desc,product\.id desc\s+limit p_limit/i);
    expect(readModel).not.toMatch(/\boffset\b|select\s+\*/i);
  });

  it("projects only current evidence, a valid store summary and one pending appeal",() => {
    expect(readModel).toMatch(/version\.id=product\.current_review_version_id and version\.product_id=product\.id/i);
    expect(readModel).toMatch(/pending_appeal\.product_id=product\.id and pending_appeal\.status='pending'/i);
    expect(readModel).toMatch(/store\.status in \('draft','pending','active','rejected','disabled'\)/i);
    expect(readModel).not.toMatch(/owner_id|submitted_by|reviewed_by|request_fingerprint|source_event_key/i);
  });

  it("keeps execution server-only and gives the queue a matching composite index",() => {
    expect(readModel).toMatch(/products_platform_review_queue_v1_idx[\s\S]+\(status,updated_at desc,id desc\)/i);
    expect(readModel).toMatch(/revoke all on function public\.list_platform_product_reviews_v1\([\s\S]+from public,anon,authenticated,service_role/i);
    expect(readModel).toMatch(/grant execute on function public\.list_platform_product_reviews_v1\([\s\S]+to service_role/i);
  });

  it("keeps review state and merchant notification in one hardened transaction",() => {
    expect(migration).toMatch(/function public\.review_product_version\([\s\S]+security invoker\s+set search_path = ''/i);
    expect(migration).toMatch(/update public\.product_review_versions[\s\S]+update public\.products[\s\S]+insert into public\.notifications/i);
    expect(migration).toMatch(/'product-review:' \|\| v_version\.id::text[\s\S]+on conflict do nothing/i);
  });
});
