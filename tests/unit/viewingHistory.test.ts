import { describe, expect, it, vi } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import { decodeViewingHistoryCursor, encodeViewingHistoryCursor, normalizeViewingHistoryLimit, type ViewingHistoryRepository } from "../../server/context/viewing-history.ts";
import { createViewingHistoryService } from "../../server/orchestration/viewing-history-service.ts";
import { createViewingHistoryRoutes } from "../../server/api/routes/viewing-history-routes.ts";

const accountId = "b5000000-0000-4000-8000-000000000001", productId = "b3000000-0000-4000-8000-000000000001";
const principal = { accountId } as IdentityPrincipal;
const cursor = { at: "2026-10-20T01:02:03.123456Z", type: "product" as const, id: productId };
function repository(overrides: Partial<ViewingHistoryRepository> = {}): ViewingHistoryRepository {
  return { ensurePrincipal: vi.fn(async () => undefined), record: vi.fn(async () => true),
    list: vi.fn(async () => ({ items: [], next: cursor })), clear: vi.fn(async () => 3), remove: vi.fn(async () => true), ...overrides };
}

describe("viewing history context", () => {
  it("binds cursors to the account and the type filter", () => {
    const encoded = encodeViewingHistoryCursor(cursor, accountId, "product");
    expect(decodeViewingHistoryCursor(encoded, accountId, "product")).toEqual(cursor);
    expect(() => decodeViewingHistoryCursor(encoded, "b5000000-0000-4000-8000-000000000002", "product")).toThrow(expect.objectContaining({ code: "VIEWING_HISTORY_CURSOR_INVALID" }));
    expect(() => decodeViewingHistoryCursor(encoded, accountId, null)).toThrow(expect.objectContaining({ code: "VIEWING_HISTORY_CURSOR_INVALID" }));
    expect(() => decodeViewingHistoryCursor("not-json", accountId, null)).toThrow(expect.objectContaining({ code: "VIEWING_HISTORY_CURSOR_INVALID" }));
    expect(decodeViewingHistoryCursor(null, accountId, null)).toBeNull();
  });
  it("strictly bounds page sizes", () => {
    expect(normalizeViewingHistoryLimit(null)).toBe(30);
    expect(normalizeViewingHistoryLimit("50")).toBe(50);
    for (const value of ["0", "51", "1.5", "-1", "abc"]) expect(() => normalizeViewingHistoryLimit(value)).toThrow(expect.objectContaining({ code: "VIEWING_HISTORY_LIMIT_INVALID" }));
  });
});

describe("viewing history service and routes", () => {
  it("validates before touching the database and syncs the account first", async () => {
    const repo = repository(), service = createViewingHistoryService(repo);
    await expect(service.record(principal, "store", productId)).rejects.toMatchObject({ statusCode: 400, code: "VIEWING_HISTORY_TYPE_INVALID" });
    await expect(service.record(principal, "product", "x")).rejects.toMatchObject({ statusCode: 400, code: "VIEWING_HISTORY_RESOURCE_INVALID" });
    expect(repo.ensurePrincipal).not.toHaveBeenCalled();
    await expect(service.record(principal, "product", productId.toUpperCase())).resolves.toEqual({ type: "product", id: productId, recorded: true });
    expect(repo.record).toHaveBeenCalledWith(accountId, "product", productId);
    const page = await service.list(principal, { type: "product", cursor: null, limit: "5" });
    expect(repo.list).toHaveBeenCalledWith(accountId, "product", null, 5);
    expect(decodeViewingHistoryCursor(page.next_cursor, accountId, "product")).toEqual(cursor);
    await expect(service.clear(principal)).resolves.toEqual({ cleared: 3 });
  });

  it("routes the three endpoints and leaves other paths alone", async () => {
    const service = { record: vi.fn(async () => ({ recorded: true })), list: vi.fn(async () => ({ items: [] })), clear: vi.fn(async () => ({ cleared: 0 })) };
    const sent: unknown[] = [];
    const route = createViewingHistoryRoutes({ service: service as never, authenticate: vi.fn(async () => principal), send: (_res, status, body) => sent.push({ status, body }) });
    const call = (method: string, path: string) => route({ req: { method, headers: {} } as never, res: {} as never, url: new URL(`http://test${path}`) });
    await expect(call("PUT", `/api/me/viewing-history/product/${productId}`)).resolves.toBe(true);
    expect(service.record).toHaveBeenCalledWith(principal, "product", productId);
    await expect(call("GET", "/api/me/viewing-history?type=content&limit=10&cursor=c1")).resolves.toBe(true);
    expect(service.list).toHaveBeenCalledWith(principal, { type: "content", cursor: "c1", limit: "10" });
    await expect(call("DELETE", "/api/me/viewing-history")).resolves.toBe(true);
    expect(sent).toEqual([{ status: 200, body: { recorded: true } }, { status: 200, body: { items: [] } }, { status: 200, body: { cleared: 0 } }]);
    await expect(call("POST", "/api/me/viewing-history")).resolves.toBe(false);
    await expect(call("GET", "/api/me/other")).resolves.toBe(false);
  });
});
