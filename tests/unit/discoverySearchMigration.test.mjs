import { readFileSync } from "node:fs";
import path from "node:path";
import { describe,expect,it } from "vitest";

describe("discovery search migration",()=>{
  const migration=readFileSync(path.resolve(process.cwd(),"supabase/migrations/20260730101303_add_unified_discovery_search.sql"),"utf8");

  it("uses indexed cursor search and filters unpublished or unqualified resources",()=>{
    expect(migration).toContain("create extension if not exists pg_trgm");
    expect(migration).toContain("using gin (lower(public_title) gin_trgm_ops)");
    expect(migration).toContain("where publication_status='published' and moderation_status='active' and visibility='public'");
    expect(migration).toContain("store.qualification_expires_at > now()");
    expect(migration).toContain("candidate.score < p_before_score");
    expect(migration).not.toMatch(/\boffset\s+p_/iu);
  });

  it("isolates bounded account history and removes raw queries from telemetry",()=>{
    const eventTable=migration.match(/create table if not exists public\.discovery_search_events \([\s\S]+?\n\);/u)?.[0] || "";
    expect(migration).toContain("alter table public.account_search_history enable row level security");
    expect(migration).toContain("revoke all on public.account_search_history,public.discovery_search_events");
    expect(migration).toContain("unique(user_id,query_fingerprint,resource_type)");
    expect(migration).toContain("offset 20");
    expect(eventTable).not.toMatch(/\b(query_text|user_id)\b/iu);
    expect(eventTable).toContain("query_fingerprint text not null");
    expect(migration).not.toMatch(/grant\s+execute[\s\S]+to\s+(anon|authenticated)/iu);
  });
});
