import { afterEach, expect, it, vi } from "vitest";
import { createPrivateRecoveryApi, decodeRecoveryOperation } from "../../src/app/features/admin/privateRecoveryApi";
import { setApiAccessTokenProvider, setApiSessionRecoveryProvider } from "../../src/app/services/httpClient";
import { sendApiRequest } from "../../src/app/services/httpTransport";
import { recoveryDetail, recoveryTestId as id } from "../fixtures/private-recovery-client";
vi.mock("../../src/app/services/httpTransport", () => ({ sendApiRequest: vi.fn() }));
const api = () => createPrivateRecoveryApi({ accessToken: "synthetic-original", isCurrent: () => true }, id), signal = () => new AbortController().signal;
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
afterEach(() => { vi.clearAllMocks(); vi.useRealTimers(); setApiAccessTokenProvider(null); setApiSessionRecoveryProvider(null); });
it.each([{ reason: "unknown" }, { objectPresence: "present" }, { reviewCount: -1 }, { recoveryAttempt: 0 }, { hasTask: "true" }, { leaseUntil: "invalid" }, { generationId: "bad" }, { observationVersion: 1.5 }])("rejects invalid snapshot presentation: %j", override => {
  const item = recoveryDetail(); expect(() => decodeRecoveryOperation({ ...item, snapshot: { ...item.snapshot, ...override } })).toThrow();
});
it("projects only public snapshot fields", () => { const item = recoveryDetail(); expect(decodeRecoveryOperation({ ...item, token: "secret", snapshot: { ...item.snapshot, objectKey: "secret" } })).toEqual({ revision: item.revision, snapshot: item.snapshot });
  for (const generationStatus of ["queued", "processing", "completed", "failed", "cancel_requested", "cancelled"]) expect(decodeRecoveryOperation({ ...item, snapshot: { ...item.snapshot, generationStatus } }).snapshot.generationStatus).toBe(generationStatus);
});
it.each(["duplicates", "backwards", "bad-cursor"])("rejects unsafe pagination: %s", async mode => {
  const item = recoveryDetail(), other = recoveryDetail("22345678-1234-4234-8234-123456789abc");
  vi.mocked(sendApiRequest).mockResolvedValue(response({ items: mode === "backwards" ? [other, item] : mode === "duplicates" ? [item, item] : [item], nextCursor: mode === "bad-cursor" ? id : null }));
  await expect(api().list(null, signal())).rejects.toThrow();
});
it("rejects another task's detail and review history", async () => {
  vi.mocked(sendApiRequest).mockResolvedValue(response(recoveryDetail("22345678-1234-4234-8234-123456789abc"))); await expect(api().read(id, signal())).rejects.toThrow();
});
it("pins the original identity without scoped authentication retry", async () => {
  const recover = vi.fn(async () => "another-token"); setApiSessionRecoveryProvider(recover); vi.mocked(sendApiRequest).mockResolvedValue(response({}, 401));
  await expect(api().list(null, signal())).rejects.toMatchObject({ status: 401 }); expect(recover).not.toHaveBeenCalled(); expect(sendApiRequest).toHaveBeenCalledTimes(1);
  expect(sendApiRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cache: "no-store" }), "synthetic-original");
});
it("rejects a changed session before and after dispatch", async () => {
  let current = false; const client = createPrivateRecoveryApi({ accessToken: "synthetic", isCurrent: () => current }, id);
  await expect(client.list(null, signal())).rejects.toThrow(); expect(sendApiRequest).not.toHaveBeenCalled(); current = true;
  vi.mocked(sendApiRequest).mockImplementation(async () => { current = false; return response({ items: [], nextCursor: null }); }); await expect(client.list(null, signal())).rejects.toThrow();
});
it.each(["actor", "revision", "note", "status"])("rejects an unbound review receipt: %s", async mode => {
  const note = "核对原任务后等待后续证据补充", revision = "a".repeat(64);
  vi.mocked(sendApiRequest).mockResolvedValue(response({ replayed: false, review: { reviewId: id, generationId: id, actorId: mode === "actor" ? "22345678-1234-4234-8234-123456789abc" : id, revision: mode === "revision" ? "b".repeat(64) : revision, note: mode === "note" ? "这是另一份不同的复核说明" : note, createdAt: "2026-09-07T01:00:00Z" } }, mode === "status" ? 202 : 200));
  await expect(api().review({ generationId: id, key: id, revision, note }, signal())).rejects.toThrow();
});
it("sends only the original key, revision and note", async () => {
  const command = { generationId: id, key: id, revision: "a".repeat(64), note: "原任务已核对，等待后续证据" };
  vi.mocked(sendApiRequest).mockResolvedValue(response({ replayed: true, review: { ...command, reviewId: id, actorId: id, createdAt: "2026-09-07T00:00:00Z" } })); await api().review(command, signal());
  expect(sendApiRequest).toHaveBeenCalledWith(`/api/admin/ai-private-recovery/${id}/reviews`, expect.objectContaining({ method: "POST", headers: { "Idempotency-Key": id }, body: JSON.stringify({ revision: command.revision, note: command.note }) }), "synthetic-original");
});
it.each(["timeout", "abort"])("bounds an unresponsive transport after %s", async mode => {
  vi.useFakeTimers(); const controller = new AbortController(); vi.mocked(sendApiRequest).mockImplementation(() => new Promise(() => {}));
  const check = expect(api().list(null, controller.signal)).rejects.toThrow(); if (mode === "timeout") await vi.advanceTimersByTimeAsync(10000); else controller.abort(); await check;
});
it.each([{ objectKey: "private/key" }, { reason: "unknown" }, { agentScope: "guessed" }, { state: "completed" }])("rejects unsafe ownership DTO %j", async override => {
  vi.mocked(sendApiRequest).mockResolvedValue(response({ items: [{ generationId: id, state: "needs_review", reason: "original_identity_missing", agentScope: "missing", ...override }], nextCursor: null }));
  await expect(api().ownershipBlocks(null, signal())).rejects.toThrow();
});
it("requires forward, unique ownership cursors", async () => {
  const item = { generationId: id, state: "needs_review", reason: "original_identity_missing", agentScope: "missing" };
  for (const page of [{ items: [item, item], nextCursor: null }, { items: [item], nextCursor: id }]) {
    vi.mocked(sendApiRequest).mockResolvedValue(response(page)); await expect(api().ownershipBlocks(null, signal())).rejects.toThrow();
  }
});
it("requests only the read-only ownership path under the original session", async () => {
  vi.mocked(sendApiRequest).mockResolvedValue(response({ items: [], nextCursor: null }));
  expect(await api().ownershipBlocks(null, signal())).toEqual({ items: [], nextCursor: null });
  expect(sendApiRequest).toHaveBeenCalledWith("/api/admin/ai-private-recovery/ownership-blocks?limit=20", expect.objectContaining({ cache: "no-store" }), "synthetic-original");
});
