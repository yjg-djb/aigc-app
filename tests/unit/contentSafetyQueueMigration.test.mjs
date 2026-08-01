import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe,expect,it } from "vitest";

const migration=readFileSync(
  resolve(process.cwd(),"supabase/migrations/20260731123614_add_content_safety_queue_read_model_v1.sql"),
  "utf8",
);

describe("content-safety queue database read model",() => {
  it("uses a versioned invoker RPC with a fixed filter and keyset contract",() => {
    expect(migration).toMatch(/function public\.list_content_safety_cases_v1\([\s\S]+p_queue text[\s\S]+p_resource_type text[\s\S]+p_resource_id uuid[\s\S]+p_before_at timestamptz[\s\S]+p_before_id text[\s\S]+p_limit integer/i);
    expect(migration).toMatch(/stable\s+security invoker\s+set search_path = ''/i);
    expect(migration).toMatch(/resource\.created_at < p_before_at[\s\S]+resource\.case_id collate "C" < p_before_id collate "C"/i);
    expect(migration).toMatch(/order by resource\.created_at desc,resource\.case_id collate "C" desc\s+limit p_limit/i);
    expect(migration).not.toMatch(/\boffset\b/i);
  });

  it("projects moderation-safe fields without reading private creation payloads",() => {
    expect(migration).toContain("creation.public_title");
    expect(migration).toContain("creation.public_body");
    expect(migration).not.toContain("creation.payload");
    expect(migration).not.toMatch(/reporter_id|request_fingerprint|source_event_key|assigned_to/iu);
    expect(migration).toMatch(/jsonb_build_object\([\s\S]+'details',report\.details/i);
  });

  it("keeps execution server-only and adds only queue-matched indexes",() => {
    expect(migration).toMatch(/revoke all on function public\.list_content_safety_cases_v1\([\s\S]+from public,anon,authenticated,service_role/i);
    expect(migration).toMatch(/grant execute on function public\.list_content_safety_cases_v1\([\s\S]+to service_role/i);
    expect(migration).toMatch(/content_reports_active_resource_created_idx[\s\S]+where status in \('pending','under_review'\)/i);
    expect(migration).toMatch(/creation_projects_publication_review_queue_idx[\s\S]+where publication_status = 'pending_review'/i);
    expect(migration).toMatch(/content_comments_moderation_queue_idx[\s\S]+where moderation_status in \('reviewing','hidden'\)/i);
  });
});
