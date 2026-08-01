import { readFileSync } from "node:fs";
import path from "node:path";
import { describe,expect,it } from "vitest";

describe("market experience migration",()=>{
  const migration=readFileSync(path.resolve(process.cwd(),"supabase/migrations/20260730124707_add_versioned_market_experience.sql"),"utf8");

  it("versions releases with qualified stores and indexed public ordering",()=>{
    expect(migration).toContain("create table if not exists public.market_experience_versions");
    expect(migration).toContain("create table if not exists public.market_experience_items");
    expect(migration).toContain("where status = 'published'");
    expect(migration).toContain("market_experience_items_release_order_idx");
    expect(migration).toContain("store.qualification_expires_at <= now()");
    expect(migration).toContain("pg_catalog.pg_advisory_xact_lock");
  });

  it("keeps tables server-owned and records every transition in immutable platform audit history",()=>{
    expect(migration).toContain("alter table public.market_experience_versions enable row level security");
    expect(migration).toContain("revoke all on public.market_experience_versions, public.market_experience_items");
    expect(migration).not.toMatch(/grant\s+(select|insert|update|delete)[\s\S]{0,120}\s+to\s+(anon|authenticated)/iu);
    expect(migration).toContain("'market_experience.publish'");
    expect(migration).toContain("'market_experience.restore'");
    expect(migration).toContain("v_source.effective_until > now()");
    expect(migration).toContain("Copies a historical release into a new draft");
  });
});
