import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { PrivateOperationsRepository } from "../../server/context/ai-private-operations.ts";
import { createPrivateOperationsService } from "../../server/orchestration/ai-private-operations-service.ts";
import { createPrivateOperationsCandidateRoutes } from "../../server/api/routes/ai-private-operations-candidate-routes.ts";

const id = randomUUID(), key = randomUUID(), revision = "a".repeat(64), scope = "b".repeat(64);
const principal: IdentityPrincipal = { accountId: id, subject: "synthetic", issuer: "synthetic", email: null, displayName: "Synthetic", avatarUrl: null, role: "admin", assuranceLevel: "aal2", authenticationMethods: [] };
function setup() {
  const repository = { list: vi.fn<PrivateOperationsRepository["list"]>(), read: vi.fn<PrivateOperationsRepository["read"]>(), review: vi.fn<PrivateOperationsRepository["review"]>() };
  return { repository, service: createPrivateOperationsService(repository, scope) };
}
it.each([{ role: "consumer" as const }, { role: "merchant" as const }, { assuranceLevel: "aal1" as const }])("requires strong administrator authority: %j", override => {
  const s = setup(), actor = { ...principal, ...override };
  expect(() => s.service.list(actor)).toThrow(); expect(() => s.service.read(actor, id)).toThrow(); expect(() => s.service.review(actor, id, key, revision, "Synthetic review note")).toThrow();
  expect(s.repository.list).not.toHaveBeenCalled(); expect(s.repository.review).not.toHaveBeenCalled();
});
it.each(["short", "x".repeat(501), "Synthetic\nreview", "Synthetic\u0000review"])("rejects an invalid review note before persistence: %s", note => {
  const s = setup(); expect(() => s.service.review(principal, id, key, revision, note)).toThrow(); expect(s.repository.review).not.toHaveBeenCalled();
});
it("binds the actor, fixed scope and exact snapshot to the normalized note", async () => {
  const s = setup(); await s.service.review(principal, id, key, revision, "  Synthetic review note  ");
  expect(s.repository.review).toHaveBeenCalledWith(id, scope, id, key, revision, "Synthetic review note");
  expect(Object.keys(s.service)).toEqual(["list", "read", "review"]);
});
it.each(["key", "revision", "id"])("rejects malformed %s without storage calls", field => {
  const s = setup(); expect(() => s.service.review(principal, field === "id" ? "invalid" : id, field === "key" ? "invalid" : key, field === "revision" ? "invalid" : revision, "Synthetic review note")).toThrow(); expect(s.repository.review).not.toHaveBeenCalled();
});
function routeSetup(actor = principal) {
  const s = setup(), authenticate = vi.fn(async () => actor), readJsonBody = vi.fn(async (): Promise<unknown> => ({ revision, note: "Synthetic review note" })), send = vi.fn(), setHeader = vi.fn();
  const route = createPrivateOperationsCandidateRoutes({ operations: s.service, authenticate, readJsonBody, send });
  const call = (path: string, method = "GET", headers: IncomingMessage["headers"] = {}) => route({ url: new URL(path, "https://synthetic.invalid"), req: { method, headers } as IncomingMessage, res: { setHeader } as unknown as ServerResponse });
  return { ...s, authenticate, readJsonBody, send, setHeader, call };
}
it("serves bounded pagination with private no-store headers", async () => {
  const s = routeSetup(); expect(await s.call(`/api/admin/ai-private-recovery?limit=12&after=${id}`)).toBe(true);
  expect(s.repository.list).toHaveBeenCalledWith(id, scope, 12, id); expect(s.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store, private");
});
it.each(["limit=51", "limit=0", "limit=1&limit=2", "scope=other"])("rejects invalid list query %s", async query => {
  const s = routeSetup(); await expect(s.call(`/api/admin/ai-private-recovery?${query}`)).rejects.toThrow(); expect(s.repository.list).not.toHaveBeenCalled();
});
it("requires authentication before parsing review contents", async () => {
  const s = routeSetup({ ...principal, assuranceLevel: "aal1" }); await expect(s.call(`/api/admin/ai-private-recovery/${id}/reviews`, "POST", { "idempotency-key": key })).rejects.toThrow(); expect(s.readJsonBody).not.toHaveBeenCalled();
});
it("writes only a note and revision through the candidate route", async () => {
  const s = routeSetup(); await s.call(`/api/admin/ai-private-recovery/${id}/reviews`, "POST", { "idempotency-key": key }); expect(s.repository.review).toHaveBeenCalledWith(id, scope, id, key, revision, "Synthetic review note");
});
it.each([{ revision, note: "Synthetic review note", status: "completed" }, { note: "Synthetic review note" }, []])("rejects unrecognized review facts: %j", async body => {
  const s = routeSetup(); s.readJsonBody.mockResolvedValue(body); await expect(s.call(`/api/admin/ai-private-recovery/${id}/reviews`, "POST", { "idempotency-key": key })).rejects.toThrow(); expect(s.repository.review).not.toHaveBeenCalled();
});
it("leaves unrelated generation routes untouched", async () => { const s = routeSetup(); expect(await s.call("/api/ai/generate", "POST")).toBe(false); expect(s.authenticate).not.toHaveBeenCalled(); });
