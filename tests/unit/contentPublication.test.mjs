import { readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  decodeContentCursor,
  encodeContentCursor,
  normalizePublicationInput,
  paginateLocalContent,
  privatePublicationRecord,
  publicContentRecord,
} from "../../server/services/content-publication.mjs";

const creationId = "11111111-1111-4111-8111-111111111111";
const productId = "22222222-2222-4222-8222-222222222222";

function creation(overrides = {}) {
  return {
    id:creationId,
    user_id:"33333333-3333-4333-8333-333333333333",
    product_id:productId,
    status:"completed",
    title:"私人作品标题",
    payload:{
      prompt:"不得公开的私人提示词",
      item:{
        title:"私人作品标题",
        story:"默认公开说明",
        img:`/generated/${creationId}.webp`,
      },
    },
    publication_status:"private",
    publication_version:0,
    moderation_status:"active",
    updated_at:"2026-07-30T05:00:00.000Z",
    ...overrides,
  };
}

describe("content publication boundary", () => {
  it("derives assets and product links from the owned private creation", () => {
    const normalized = normalizePublicationInput(creation(),{
      title:"  城市通勤短夹克  ",
      body:"公开设计说明",
      content_kind:"product",
      expected_version:0,
      cover_asset_ref:"https://attacker.example/asset.png",
      related_product_ids:["44444444-4444-4444-8444-444444444444"],
    });

    expect(normalized.payload).toMatchObject({
      title:"城市通勤短夹克",
      body:"公开设计说明",
      cover_asset_ref:`/generated/${creationId}.webp`,
      related_product_ids:[productId],
    });
    expect(normalized.payload).not.toHaveProperty("prompt");
  });

  it("rejects external and transient assets instead of publishing arbitrary URLs", () => {
    expect(() => normalizePublicationInput(creation({
      payload:{ item:{ img:"https://attacker.example/private.png" } },
    }),{ title:"标题",body:"说明",content_kind:"product" }))
      .toThrow(/持久化封面/);
  });

  it("uses a stable opaque cursor and keyset pagination", () => {
    const rows = [
      creation({ id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",publication_status:"published",visibility:"public",published_at:"2026-07-30T05:00:00.000Z" }),
      creation({ id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",publication_status:"published",visibility:"public",published_at:"2026-07-30T04:00:00.000Z" }),
      creation({ id:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",publication_status:"private",visibility:"public",published_at:"2026-07-30T03:00:00.000Z" }),
    ];
    const cursorValue = encodeContentCursor(rows[0]);
    const cursor = decodeContentCursor(cursorValue);

    expect(cursorValue).not.toContain(rows[0].id);
    expect(paginateLocalContent(rows,cursor,10).map(item => item.id)).toEqual([rows[1].id]);
  });

  it("returns only explicit public fields and never leaks payload or raw database names", async () => {
    const record = await publicContentRecord(creation({
      content_kind:"product",
      public_title:"公开标题",
      public_body:"公开说明",
      cover_asset_ref:`/generated/${creationId}.webp`,
      related_product_ids:[productId],
      publication_version:2,
      published_at:"2026-07-30T05:00:00.000Z",
      profiles:{ display_name:"公开作者",avatar_url:null },
    }));

    expect(record).toMatchObject({ title:"公开标题",body:"公开说明",cover_url:`/generated/${creationId}.webp` });
    expect(record).not.toHaveProperty("payload");
    expect(record).not.toHaveProperty("cover_asset_ref");
    expect(JSON.stringify(record)).not.toContain("不得公开的私人提示词");
    expect(privatePublicationRecord(creation())).toMatchObject({ creation_status:"completed",publication_status:"private" });
  });
});

describe("content publication migration security contract", () => {
  it("keeps writes service-only, events append-only, and feed payload explicit", async () => {
    const sql = await readFile(path.join(process.cwd(),"supabase/migrations/20260730051018_add_consumer_content_publication.sql"),"utf8");

    expect(sql).toMatch(/revoke insert, update, delete on public\.creation_projects from authenticated/i);
    expect(sql).toMatch(/revoke all on public\.content_publication_events from public, anon, authenticated, service_role/i);
    expect(sql).toMatch(/before update or delete on public\.content_publication_events/i);
    expect(sql).toMatch(/creation_id uuid not null references public\.creation_projects\(id\) on delete restrict/i);
    expect(sql).toMatch(/security invoker set search_path = ''/i);
    expect(sql).toMatch(/p_request_fingerprint text/i);
    expect(sql).toMatch(/public_title\s*=\s*null[\s\S]*public_body\s*=\s*null[\s\S]*cover_asset_ref\s*=\s*null/i);
    const feedFunction = sql.slice(sql.indexOf("create or replace function public.list_public_content_feed"));
    expect(feedFunction).not.toMatch(/creation\.payload/i);
    expect(feedFunction).not.toMatch(/grant execute[\s\S]*to authenticated/i);
  });

  it("keeps publication appeals service-owned, idempotent, version-bounded, and auditable", async () => {
    const sql = await readFile(path.join(process.cwd(),"supabase/migrations/20260730062422_add_content_publication_appeals.sql"),"utf8");

    expect(sql).toMatch(/alter table public\.content_publication_appeals enable row level security/i);
    expect(sql).toMatch(/revoke all on public\.content_publication_appeals from public, anon, authenticated, service_role/i);
    expect(sql).toMatch(/grant select, insert, update on public\.content_publication_appeals to service_role/i);
    expect(sql).toMatch(/security invoker set search_path = ''/i);
    expect(sql).toMatch(/content_publication_appeals_one_pending_idx[\s\S]*where status = 'pending'/i);
    expect(sql).toMatch(/content_publication_appeals_one_decision_per_version_idx[\s\S]*where status <> 'superseded'/i);
    expect(sql).toMatch(/CONTENT_PUBLICATION_APPEAL_IDEMPOTENCY_CONFLICT/i);
    expect(sql).toMatch(/CONTENT_PUBLICATION_APPEAL_ALREADY_DECIDED/i);
    expect(sql).toMatch(/'appeal_submit','appeal_approve','appeal_reject'/i);
    expect(sql).toMatch(/content\.publication_appeal_/i);
    expect(sql).toMatch(/insert into public\.notifications/i);
    const tableDefinition=sql.slice(sql.indexOf("create table if not exists public.content_publication_appeals"),sql.indexOf("create unique index"));
    expect(tableDefinition).not.toMatch(/payload|asset_ref|media_path/i);
  });
});
