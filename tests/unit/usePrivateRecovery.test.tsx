import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { usePrivateRecovery } from "../../src/app/features/admin/usePrivateRecovery";
import { ApiRequestError } from "../../src/app/services/httpClient";
import type { RecoveryApi } from "../../src/app/features/admin/privateRecoveryApi";
import { recoveryDetail, recoveryTestId as id } from "../fixtures/private-recovery-client";
let root: Root | undefined, container: HTMLDivElement | undefined;
afterEach(async () => { if (root) await act(async () => root!.unmount()); container?.remove(); root = undefined; vi.useRealTimers(); });
async function setup() {
  vi.useFakeTimers(); const detail = recoveryDetail();
  const api = { ownershipBlocks: vi.fn<RecoveryApi["ownershipBlocks"]>(async () => ({ items: [], nextCursor: null })), list: vi.fn<RecoveryApi["list"]>(async () => ({ items: [detail], nextCursor: null })), read: vi.fn<RecoveryApi["read"]>(async () => detail), review: vi.fn<RecoveryApi["review"]>(async command => ({ reviewId: id, generationId: id, actorId: id, revision: command.revision, note: command.note, createdAt: "2026-09-07T00:00:00Z" })) };
  let model!: ReturnType<typeof usePrivateRecovery>;
  function Harness() { model = usePrivateRecovery(api); return null; }
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<Harness/>)); await act(async () => vi.advanceTimersByTimeAsync(0));
  await act(async () => model.open(id)); await act(async () => model.setNote("核对原任务后等待后续证据补充"));
  return { api, detail, get model() { return model; } };
}
it("preserves the exact unknown command and blocks switching until its receipt is known", async () => {
  const s = await setup(); s.api.review.mockRejectedValueOnce(Error("lost")); await act(async () => s.model.review()); const original = s.model.intent!.command;
  await act(async () => s.model.load()); expect(s.model.intent?.command).toEqual(original);
  await act(async () => s.model.review()); expect(s.api.review.mock.calls.map(c => c[0])).toEqual([original, original]); expect(s.model.intent).toBeNull(); expect(s.model.notice).toContain("已保存");
});
it("only re-reads after a saved receipt when the refreshed detail fails", async () => {
  const s = await setup(); s.api.read.mockRejectedValueOnce(Error("lost read")); await act(async () => s.model.review()); expect(s.model.intent?.accepted).toBe(true);
  await act(async () => s.model.review()); expect(s.api.review).toHaveBeenCalledTimes(1); expect(s.model.intent).toBeNull();
});
it("requires a fresh snapshot and explicit new submission after a conflict", async () => {
  const s = await setup(); s.api.review.mockRejectedValueOnce(new ApiRequestError("changed", 409, "AI_PRIVATE_REVIEW_SNAPSHOT_CHANGED", null)); await act(async () => s.model.review());
  expect(s.model.detail).toBeNull(); expect(s.model.intent).toBeNull(); expect(s.model.note).not.toBe(""); const original = s.api.review.mock.calls[0]![0];
  await act(async () => s.model.review()); expect(s.api.review).toHaveBeenCalledTimes(1); s.api.read.mockResolvedValue({ ...s.detail, revision: "b".repeat(64) });
  await act(async () => s.model.open(id, true)); await act(async () => s.model.review()); expect(s.api.review.mock.calls[1]![0]).toMatchObject({ revision: "b".repeat(64), note: original.note }); expect(s.api.review.mock.calls[1]![0].key).not.toBe(original.key);
});
it("clears private data and note when administrator authority expires", async () => {
  const s = await setup(); s.api.review.mockRejectedValue(new ApiRequestError("expired", 403, "ADMIN_REQUIRED", null)); await act(async () => s.model.review());
  expect(s.model.rows).toBeNull(); expect(s.model.detail).toBeNull(); expect(s.model.note).toBe(""); expect(s.model.intent).toBeNull();
});
it("ignores a late detail after selecting a different task", async () => {
  const s = await setup(), other = "22345678-1234-4234-8234-123456789abc"; let release!: (value: ReturnType<typeof recoveryDetail>) => void;
  s.api.read.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValueOnce(recoveryDetail(other));
  let pending!: Promise<void>; await act(async () => { pending = s.model.open(id); }); await act(async () => s.model.open(other)); await act(async () => { release(recoveryDetail()); await pending; });
  expect(s.model.detail?.snapshot.generationId).toBe(other);
});
it("prevents two simultaneous POSTs from the same page", async () => {
  const s = await setup(); await act(async () => Promise.all([s.model.review(), s.model.review()])); expect(s.api.review).toHaveBeenCalledTimes(1);
});
it("does not issue a post-refresh request after unmounting during a write", async () => {
  const s = await setup(); let release!: (value: Awaited<ReturnType<RecoveryApi["review"]>>) => void; s.api.review.mockImplementation(() => new Promise(resolve => { release = resolve; }));
  let pending!: Promise<void>; await act(async () => { pending = s.model.review(); }); await act(async () => root!.unmount()); root = undefined;
  await act(async () => { release({ reviewId: id, actorId: id, generationId: id, revision: s.detail.revision, note: "核对原任务后等待后续证据补充", createdAt: "2026-09-07T00:00:00Z" }); await pending; }); expect(s.api.read).toHaveBeenCalledTimes(1);
});
