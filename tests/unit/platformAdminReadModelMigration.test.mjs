import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe,expect,it } from "vitest";

const migration=readFileSync(
  resolve(process.cwd(),"supabase/migrations/20260731142332_add_platform_overview_and_role_assignment_read_models_v1.sql"),
  "utf8",
);

describe("platform overview and role-assignment database read models",() => {
  it("aggregates every dashboard count inside one versioned invoker function",() => {
    const overview=migration.split("create or replace function public.list_platform_admin_role_assignments_v1")[0];
    expect(overview).toMatch(/function public\.get_platform_overview_metrics_v1\(\)[\s\S]+stable\s+security invoker\s+set search_path = ''/i);
    expect(overview).toMatch(/count\(\*\) filter \(where store\.status='pending'\)[\s\S]+product\.status='pending_review'[\s\S]+customer_order\.status in \('paid','processing','shipped'\)/i);
    expect(overview).toMatch(/request\.status in \([\s\S]+'pending_platform'[\s\S]+adjustment\.status in \('draft','pending_review'\)[\s\S]+report\.status in \('pending','under_review'\)[\s\S]+job\.status='failed'/i);
    expect(overview).not.toMatch(/\blimit\s+5000\b|\bselect\s+\*|owner_id|user_id/i);
  });

  it("uses a shared checked time and a created-at/id cursor for role scopes",() => {
    const list=migration.split("create or replace function public.list_platform_admin_role_assignments_v1")[1]
      .split("create or replace function public.get_platform_admin_role_assignment_v1")[0];
    expect(list).toMatch(/p_scope text[\s\S]+p_checked_at timestamptz[\s\S]+p_before_at timestamptz[\s\S]+p_before_id uuid[\s\S]+p_limit integer/i);
    expect(list).toMatch(/'all','effective','expired','revoked'[\s\S]+assignment\.expires_at > p_checked_at[\s\S]+assignment\.expires_at <= p_checked_at/i);
    expect(list).toMatch(/assignment\.created_at < p_before_at[\s\S]+assignment\.id < p_before_id[\s\S]+order by assignment\.created_at desc,assignment\.id desc\s+limit p_limit/i);
    expect(list).not.toMatch(/\boffset\b|assigned_by|select\s+\*|email|phone/i);
  });

  it("adds matching list indexes and keeps list/detail functions server-only",() => {
    expect(migration).toMatch(/platform_admin_roles_keyset_v1_idx[\s\S]+\(created_at desc,id desc\)/i);
    expect(migration).toMatch(/platform_admin_roles_status_keyset_v1_idx[\s\S]+\(status,created_at desc,id desc\)/i);
    expect(migration).toMatch(/revoke all on function public\.get_platform_overview_metrics_v1\(\)[\s\S]+public\.list_platform_admin_role_assignments_v1\([\s\S]+public\.get_platform_admin_role_assignment_v1\(uuid\)[\s\S]+from public,anon,authenticated,service_role/i);
    expect(migration).toMatch(/grant execute on function public\.get_platform_overview_metrics_v1\(\)[\s\S]+to service_role/i);
  });
});
