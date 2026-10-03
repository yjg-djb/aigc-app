import { describe, expect, it, vi } from "vitest";
import type { MobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createPublicEntityRepository, decodePublicEntityPage, mergePublicEntityPages } from "../../apps/mobile/src/shared/content/publicEntityRepository.ts";
import { decodePublicContent } from "../../apps/mobile/src/shared/content/publicContentDecoder.ts";
const creator = "90000000-0000-4000-8000-000000000001";
const store = "90000000-0000-4000-8000-000000000002";
const work = "90000000-0000-4000-8000-000000000003";
function wire(type = "creator", target = creator, tab = "content") {
  return { profile: { type, id: target, title: "日常衣橱", subtitle: "", image_url: "/public/avatar.webp", badge: "", creator_id: creator, store_id: store, counts: { works: 5, followers: 0, products: 2 }, viewer: { following: false } },
    items: [{ type: tab, id: work, title: "发布作品", subtitle: "", image_url: "/public/work.webp", badge: "", score: 1, target: { type: tab, resource_id: work } }], next_cursor: null };
}
function metadata(data: unknown) { return { data, status: 200, requestId: "server", clientRequestId: "client", traceId: "trace" }; }
describe("public entity authoritative pages", () => {
  it("uses the exact typed owner ID, optional identity, and normalizes API-owned media", async () => {
    const requestWithMetadata = vi.fn().mockResolvedValue(metadata(wire()));
    const repo = createPublicEntityRepository({ request: vi.fn(), requestWithMetadata } as MobileApiClient, { publicAssetOrigin: "https://synthetic.invalid" });
    const read = await repo.getPage("creator", creator, "content");
    expect(requestWithMetadata).toHaveBeenCalledExactlyOnceWith(`/api/content/entities/creator/${creator}?tab=content&limit=20`, { auth: "optional" });
    expect(read.value.profile.counts).toEqual({ works: 5, followers: 0, products: 2 });
    expect(read.value.profile.imageUrl).toBe("https://synthetic.invalid/public/avatar.webp");
    expect(read.value.items[0]?.imageUrl).toBe("https://synthetic.invalid/public/work.webp");
  });
  it("keeps a store without follower identity explicitly unknown", () => {
    const payload = wire("store", store, "product");
    const profile = { ...payload.profile, creator_id: null, counts: { ...payload.profile.counts, followers: null } };
    expect(decodePublicEntityPage({ ...payload, profile }, "store", store, "product", 20, null).profile.counts.followers).toBeNull();
  });
  it.each([undefined, null, -1, 0.5, "5", true, Number.MAX_SAFE_INTEGER + 1])("refuses malformed owned-work count %s", works => {
    const payload = wire();
    expect(() => decodePublicEntityPage({ ...payload, profile: { ...payload.profile, counts: { ...payload.profile.counts, works } } }, "creator", creator, "content", 20, null)).toThrow();
  });
  it("rejects other identities, tabs, duplicate items and nonadvancing cursors", () => {
    const payload = wire();
    for (const bad of [wire("store", store), { ...payload, profile: { ...payload.profile, creator_id: store } }, wire("creator", creator, "product"), { ...payload, items: [...payload.items, ...payload.items] }, { ...payload, next_cursor: "same" }]) {
      expect(() => decodePublicEntityPage(bad, "creator", creator, "content", 20, "same")).toThrow();
    }
  });
  it("refuses invalid IDs before transport and does not treat a missing receipt as success", async () => {
    const requestWithMetadata = vi.fn().mockResolvedValue({ ...metadata(wire()), requestId: null });
    const repo = createPublicEntityRepository({ request: vi.fn(), requestWithMetadata } as MobileApiClient);
    await expect(repo.getPage("creator", "same-name", "content")).rejects.toMatchObject({ code: "INVALID_PUBLIC_ENTITY_QUERY" });
    expect(requestWithMetadata).not.toHaveBeenCalled();
    await expect(repo.getPage("creator", creator, "content")).rejects.toMatchObject({ code: "INVALID_PUBLIC_ENTITY_RESPONSE" });
  });
  it("rejects cross-owner or overlapping continuations and retains fresh server statistics", () => {
    const page = decodePublicEntityPage(wire(), "creator", creator, "content", 20, null);
    expect(() => mergePublicEntityPages(page, page, "next")).toThrow();
    expect(() => mergePublicEntityPages(page, { ...page, items: [], profile: { ...page.profile, creatorId: store } }, "next")).toThrow();
    const next = { ...page, items: [], profile: { ...page.profile, counts: { ...page.profile.counts, followers: 3 } } };
    expect(mergePublicEntityPages(page, next, "next").profile.counts.followers).toBe(3);
  });
});
const content = { id: work, kind: "scene", title: "刻字戒指", body: "", cover_url: null, video_url: null, author: { id: creator, name: "作者", avatar_url: null }, related_product_ids: [], publication_version: 1, published_at: "2026-10-03T00:00:00Z", like_count: 0, comment_count: 0, share_count: 0, viewer_liked: false, viewer_saved: false, viewer_following: false };
it("decodes actual save counts, preserving old-server absence as unknown", () => {
  expect(decodePublicContent(content).metrics.saves).toBeNull();
  for (const count of [0, 1, 41]) expect(decodePublicContent({ ...content, save_count: count }).metrics.saves).toBe(count);
  for (const count of [null, -1, true, "1", 0.5]) expect(() => decodePublicContent({ ...content, save_count: count })).toThrow();
});
