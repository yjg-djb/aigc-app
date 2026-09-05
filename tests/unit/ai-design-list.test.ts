import type { IncomingMessage, ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { AiProviderEngine } from "../../server/context/ai-generation.ts";
import { encodeDesignListCursor, normalizeDesignListQuery } from "../../server/context/ai-design-list.ts";
import type { Database } from "../../server/core/database.ts";
import { createAiGenerationRoutes } from "../../server/api/routes/ai-generation-routes.ts";
import { createAiGenerationService } from "../../server/orchestration/ai-generation-service.ts";
import { createMemoryAiGenerationRepository } from "../../server/storage/memory/ai-generation-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";

const uuid = (n: number) => `99000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const principal: IdentityPrincipal = { accountId: uuid(1), subject: "synthetic-owner", issuer: "https://identity.test", email: null, displayName: "合成账号", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] };
const other = { ...principal, accountId: uuid(2), subject: "synthetic-other" };
const fields = ["id", "title", "productType", "status", "version", "createdAt", "updatedAt"].sort();
function harness() {
  const repository = createMemoryAiGenerationRepository(), generate = vi.fn<AiProviderEngine["generate"]>(async () => { throw new Error("Provider must not run"); });
  const engine: AiProviderEngine = { configured: false, provider: "synthetic", model: "synthetic", generate, guide: async () => { throw new Error("Guide must not run"); } };
  const service = createAiGenerationService(repository, engine);
  const create = (n: number, owner = principal) => service.createDesignSession(owner, { template: { title: `作品 ${n}`, productType: "服装", private: "do-not-return" }, manufacturingProfile: { private: "do-not-return" }, idempotency_key: uuid(n) });
  return { repository, service, generate, create };
}
afterEach(() => vi.useRealTimers());
describe("account-owned saved design pages", () => {
  it("returns bounded detached summaries without private design data or writes", async () => {
    const h = harness(); await h.create(10); await h.create(11); await h.create(12, other);
    const ensure = vi.spyOn(h.repository, "ensurePrincipal"), create = vi.spyOn(h.repository, "createDesignSession");
    const page = await h.service.designSessions(principal, { limit: 1, cursor: null });
    expect(page.items).toHaveLength(1); expect(page.nextCursor).toEqual(expect.any(String)); expect(Object.keys(page.items[0]!).sort()).toEqual(fields);
    expect(JSON.stringify(page)).not.toContain("do-not-return"); expect(ensure).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled(); expect(h.generate).not.toHaveBeenCalled();
    (page.items[0] as { title: string }).title = "caller mutation";
    expect((await h.service.designSessions(principal, { limit: 20, cursor: null })).items.map(item => item.title)).toEqual(expect.arrayContaining(["作品 10", "作品 11"]));
    expect((await h.service.designSessions(other, { limit: 20, cursor: null })).items.map(item => item.title)).toEqual(["作品 12"]);
  });
  it("keeps creation ordering and UUID ties stable through edits and new insertions", async () => {
    vi.useFakeTimers(); vi.setSystemTime("2026-09-06T00:00:00Z");
    const h = harness(), a = await h.create(10); await h.create(11); await h.create(12);
    const first = await h.service.designSessions(principal, { limit: 1, cursor: null }); expect(first.items[0]!.title).toBe("作品 12");
    vi.setSystemTime("2026-09-06T00:01:00Z"); await h.service.analyzeIntent(principal, String((a.item as Record<string, unknown>).sessionId), { prompt: "private changed intent", expected_version: 1, idempotency_key: uuid(20) }); await h.create(13);
    const second = await h.service.designSessions(principal, { limit: 1, cursor: first.nextCursor });
    const third = await h.service.designSessions(principal, { limit: 1, cursor: second.nextCursor });
    expect(second.items[0]!.title).toBe("作品 11"); expect(third.items[0]).toMatchObject({ title: "作品 10", version: 2 }); expect(third.nextCursor).toBeNull();
    expect((await h.service.designSessions(principal, { limit: 1, cursor: null })).items[0]!.title).toBe("作品 13");
  });
  it("preserves cursor microseconds and binds continuation to the account", () => {
    const cursor = encodeDesignListCursor("2026-09-06T00:00:00.123456Z", uuid(10), principal.accountId);
    expect(normalizeDesignListQuery({ cursor, limit: "20" }, principal.accountId)).toMatchObject({ cursor: { at: "2026-09-06T00:00:00.123456Z", key: uuid(10) }, limit: 20 });
    expect(() => normalizeDesignListQuery({ cursor, limit: 20 }, other.accountId)).toThrow(expect.objectContaining({ code: "AI_DESIGN_CURSOR_INVALID" }));
  });
  for (const limit of [0, 51, -1, 1.5, "invalid", ""]) it(`rejects invalid limit ${JSON.stringify(limit)} before repository access`, async () => {
    const h = harness(), list = vi.spyOn(h.repository, "listDesignSessions");
    await expect(h.service.designSessions(principal, { limit, cursor: null })).rejects.toMatchObject({ statusCode: 400, code: "AI_DESIGN_PAGE_LIMIT_INVALID" }); expect(list).not.toHaveBeenCalled();
  });
  it("rejects malformed, overlong, noncanonical and wrong-shape cursors", () => {
    for (const cursor of ["!", "a".repeat(1001), "e30=", "e30", Buffer.from(JSON.stringify({ v: 2 })).toString("base64url")]) {
      expect(() => normalizeDesignListQuery({ cursor, limit: 20 }, principal.accountId)).toThrow(expect.objectContaining({ code: "AI_DESIGN_CURSOR_INVALID" }));
    }
    const good = JSON.parse(Buffer.from(encodeDesignListCursor("2026-09-06T00:00:00Z", uuid(10), principal.accountId), "base64url").toString());
    for (const change of [{ at: "2026-02-30T00:00:00Z" }, { key: "bad" }, { extra: true }]) expect(() => normalizeDesignListQuery({ cursor: Buffer.from(JSON.stringify({ ...good, ...change })).toString("base64url"), limit: 20 }, principal.accountId)).toThrow(expect.objectContaining({ code: "AI_DESIGN_CURSOR_INVALID" }));
  });
  it("uses a bounded parameterized owner join and exact microsecond continuation", async () => {
    const at = "2026-09-06T00:00:00.123456Z", row = { id: uuid(10), title: "作品", product_type: "服装", status: "active", version: 1, created_at: at, updated_at: at, idempotency_key: uuid(20), creation_consistent: true };
    let rows: Record<string, unknown>[] = [row, { ...row, id: uuid(11), idempotency_key: uuid(21) }];
    const query = vi.fn(async () => ({ rows, rowCount: rows.length })), repository = createPostgresAiGenerationRepository({ query } as unknown as Database);
    const first = await repository.listDesignSessions(normalizeDesignListQuery({ limit: 1, cursor: null }, principal.accountId));
    expect(first.items).toHaveLength(1); expect(Object.keys(first.items[0]!).sort()).toEqual(fields);
    const next = normalizeDesignListQuery({ limit: 1, cursor: first.nextCursor }, principal.accountId); await repository.listDesignSessions(next);
    const call = query.mock.calls[1] as unknown as [string, readonly unknown[]];
    expect(call[0]).toContain("s.user_id=r.user_id"); expect(call[0]).toContain("r.user_id=$1::uuid"); expect(call[0]).toContain("(r.created_at,r.idempotency_key)<($2::timestamptz,$3::uuid)");
    expect(call[0]).toContain("order by r.created_at desc,r.idempotency_key desc limit $4"); expect(call[0]).not.toMatch(/insert|delete|for update/iu); expect(call[1]).toEqual([principal.accountId, at, uuid(20), 2]);
    rows = [{ ...row, creation_consistent: false }]; await expect(repository.listDesignSessions(next)).rejects.toMatchObject({ code: "AI_DESIGN_SUMMARY_INVALID" });
    rows = []; await expect(repository.listDesignSessions(next)).resolves.toEqual({ items: [], nextCursor: null });
  });
  it("authenticates GET, forwards pagination, and honors the closed traffic gate", async () => {
    const h = harness(), authenticate = vi.fn(async () => principal), readJsonBody = vi.fn(async () => ({})), send = vi.fn(), list = vi.spyOn(h.service, "designSessions");
    const url = new URL("http://synthetic/api/ai/design/sessions?limit=1"), res = { setHeader: vi.fn() } as unknown as ServerResponse, req = { method: "GET", headers: {} } as IncomingMessage;
    await createAiGenerationRoutes({ service: h.service, authenticate, readJsonBody, send })({ req, res, url });
    expect(list).toHaveBeenCalledWith(principal, { limit: "1", cursor: null }); expect(send).toHaveBeenCalledWith(res, 200, { items: [], nextCursor: null }); expect(readJsonBody).not.toHaveBeenCalled();
    authenticate.mockClear(); list.mockClear(); send.mockClear();
    await createAiGenerationRoutes({ service: h.service, authenticate, readJsonBody, send, realUserTrafficAllowed: false })({ req, res, url });
    expect(send).toHaveBeenCalledWith(res, 503, expect.objectContaining({ code: "AI_REAL_USER_TRAFFIC_DISABLED" })); expect(authenticate).not.toHaveBeenCalled(); expect(list).not.toHaveBeenCalled();
  });
});
