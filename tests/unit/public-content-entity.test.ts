import { describe, expect, it, vi } from "vitest";
import { encodePublicContentEntityCursor, normalizePublicContentEntityQuery } from "../../server/context/public-content-entity.ts";
import { createContentCommunityService } from "../../server/orchestration/content-community-service.ts";
import { createContentCommunityRoutes } from "../../server/api/routes/content-community-routes.ts";

const id = "81000000-0000-4000-8000-000000000091", other = "81000000-0000-4000-8000-000000000092";
describe("public creator/store contracts", () => {
  it("binds cursors to identity, tab and viewer without losing timestamp precision", () => {
    const at = "2026-10-03 09:01:02.123456+00";
    const cursor = encodePublicContentEntityCursor(at, other, null, "creator", id, "content");
    expect(normalizePublicContentEntityQuery({ cursor }, null, "creator", id).cursor).toEqual({ at, id: other });
    for (const [viewer, type, target, tab] of [[other, "creator", id, "content"], [null, "store", id, "content"], [null, "creator", other, "content"], [null, "creator", id, "product"]] as const) {
      expect(() => normalizePublicContentEntityQuery({ cursor, tab }, viewer, type, target)).toThrow(expect.objectContaining({ code: "CONTENT_ENTITY_CURSOR_INVALID" }));
    }
  });
  it("rejects invalid scope/limits before repository access and returns a real missing state", async () => {
    const getPublicEntity = vi.fn().mockResolvedValue(null);
    const service = createContentCommunityService({ getPublicEntity } as never);
    for (const limit of ["1.5", "0", "51", "NaN", "-1"]) await expect(service.getPublicEntity(null, "creator", id, { limit })).rejects.toMatchObject({ code: "CONTENT_ENTITY_LIMIT_INVALID" });
    await expect(service.getPublicEntity(null, "member", id, {})).rejects.toMatchObject({ code: "CONTENT_ENTITY_TYPE_INVALID" });
    await expect(service.getPublicEntity(null, "creator", id, { tab: "private" })).rejects.toMatchObject({ code: "CONTENT_ENTITY_TAB_INVALID" });
    expect(getPublicEntity).not.toHaveBeenCalled();
    await expect(service.getPublicEntity(null, "creator", id, {})).rejects.toMatchObject({ statusCode: 404, code: "PUBLIC_CONTENT_ENTITY_NOT_FOUND" });
    expect(getPublicEntity).toHaveBeenCalledWith(null, "creator", id, { tab: "content", limit: 20, cursor: null });
  });
  it("forwards an optional-auth GET and never invokes mutation/authentication paths", async () => {
    const getPublicEntity = vi.fn().mockResolvedValue({ profile: { id }, items: [], next_cursor: null });
    const send = vi.fn(), authenticate = vi.fn(), readJsonBody = vi.fn();
    const route = createContentCommunityRoutes({ service: { getPublicEntity } as never, optionalAuthenticate: async () => null, authenticate, readJsonBody, send });
    expect(await route({ req: { method: "GET", headers: {} } as never, res: {} as never, url: new URL(`https://example.test/api/content/entities/store/${id}?tab=product&limit=7&cursor=cursor`) })).toBe(true);
    expect(getPublicEntity).toHaveBeenCalledWith(null, "store", id, { tab: "product", limit: "7", cursor: "cursor" });
    expect(send).toHaveBeenCalledWith(expect.anything(), 200, expect.objectContaining({ items: [] }));
    expect(authenticate).not.toHaveBeenCalled(); expect(readJsonBody).not.toHaveBeenCalled();
    expect(await route({ req: { method: "POST", headers: {} } as never, res: {} as never, url: new URL(`https://example.test/api/content/entities/store/${id}`) })).toBe(false);
  });
});
