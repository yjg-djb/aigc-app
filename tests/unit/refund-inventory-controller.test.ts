// @vitest-environment node
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInventoryController } from "../../src/app/features/after-sales/inventoryController";
import type { InventoryClient } from "../../src/app/features/after-sales/inventoryClient";
import { inventoryFingerprint, type InventoryAccess, type InventoryProof } from "../../src/app/features/after-sales/inventoryContract";
import type { RefundInventoryCompensation, RefundInventoryEffectDetail, RefundInventoryEffectsPage } from "../../src/app/features/after-sales/types";
import { ApiRequestError } from "../../src/app/services/httpClient";
import { actorId, approvedCompensation, compensationId, createCommand, createKey, createProof, deferred, inventoryApproved, inventoryDetail, inventoryFilter, inventoryId, inventoryPage, inventoryPending, inventoryRejected, inventorySummary, pendingCompensation, refundId, rejectedCompensation, reviewCommand, reviewerId, reviewKey, reviewProof } from "../fixtures/refund-inventory";

type Mode = "create" | "approve" | "reject";
function scenario(mode: Mode = "create") {
  const actor = mode === "create" ? actorId : reviewerId;
  const original = mode === "create" ? inventoryDetail : inventoryPending;
  const authority = mode === "create" ? inventoryPending : mode === "approve" ? inventoryApproved : inventoryRejected;
  const receipt = mode === "create" ? pendingCompensation : mode === "approve" ? approvedCompensation : rejectedCompensation;
  const key = mode === "create" ? createKey : reviewKey;
  let session = { actor, revision: 1 };
  const origin = session;
  const access = vi.fn<InventoryClient["access"]>().mockResolvedValue({ userId: actor, canManage: true });
  const summary = vi.fn<InventoryClient["summary"]>().mockResolvedValue(inventorySummary);
  const list = vi.fn<InventoryClient["list"]>().mockResolvedValue({ ...inventoryPage, items: [original], next_cursor: "page-2" });
  const create = vi.fn<InventoryClient["create"]>().mockResolvedValue(receipt);
  const review = vi.fn<InventoryClient["review"]>().mockResolvedValue(receipt);
  const read = vi.fn<InventoryClient["read"]>().mockImplementation(async () => create.mock.calls.length || review.mock.calls.length ? authority : original);
  const proof = vi.fn<InventoryClient["proof"]>().mockImplementation(async (id, operationKey) => {
    const command = mode === "create" ? create.mock.calls.at(-1)?.[1] : review.mock.calls.at(-1)?.[1];
    if (!command) throw new Error("Synthetic proof has no submitted command");
    return { ...(mode === "create" ? createProof : reviewProof), refundId: id, idempotencyKey: operationKey, action: mode, requestFingerprint: await inventoryFingerprint(id, command, operationKey) };
  });
  const api: InventoryClient = { actorId: actor, access, summary, list, read, create, review, proof };
  const makeKey = vi.fn(() => key), current = () => session.actor === origin.actor && session.revision === origin.revision;
  const controller = createInventoryController(api, current, makeKey);
  const submit = () => mode === "create" ? controller.create(createCommand.orderItemIds, createCommand.reason) : controller.review(compensationId, mode, reviewCommand.note);
  return { controller, api, access, summary, list, read, create, review, proof, makeKey, actor, original, authority, receipt, key, submit,
    leave: () => { session = { actor: inventoryId(99), revision: session.revision + 1 }; },
    returnSameAccount: () => { session = { actor, revision: session.revision + 1 }; } };
}
async function ready(s: ReturnType<typeof scenario>) { await s.controller.refresh(); await s.controller.open(refundId); expect(s.controller.getSnapshot().detail).toEqual(s.original); }
async function flush() { for (let i = 0; i < 12; i++) await Promise.resolve(); }
function rejection(status: number) { return new ApiRequestError("Synthetic inventory rejection", status, "SYNTHETIC_REJECTION", "synthetic-trace"); }
function counts(s: ReturnType<typeof scenario>) { return [s.access, s.summary, s.list, s.read, s.create, s.review, s.proof].map(spy => spy.mock.calls.length); }
beforeEach(() => { vi.stubGlobal("crypto", webcrypto); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("inventory controller immutable compensation intent", () => {
  it.each(["create", "approve", "reject"] as const)("locks same-frame %s and confirms proof plus matching history before success", async mode => {
    const s = scenario(mode); await ready(s);
    const first = s.submit(), duplicate = s.submit();
    expect(s.controller.getSnapshot().busy).not.toBe("");
    await Promise.all([first, duplicate]); await flush();
    expect(s.create.mock.calls.length + s.review.mock.calls.length).toBe(1); expect(s.makeKey).toHaveBeenCalledTimes(1);
    expect(s.proof).toHaveBeenCalledWith(refundId, s.key);
    expect(s.controller.getSnapshot()).toMatchObject({ detail: s.authority, intent: null, busy: "", actionError: "" });
    expect(s.controller.getSnapshot().notice).toContain("已核对本次补偿");
    // Approval records an audited remediation; immutable inventory effects do not pretend to restore stock.
    expect(s.controller.getSnapshot().detail?.outcome).toBe("reconciliation");
    expect(s.controller.getSnapshot().detail?.restoredQuantity).toBe(0);
  });

  it.each(["create", "approve"] as const)("keeps an unknown %s outcome locked to one normalized command/key through retry", async mode => {
    const s = scenario(mode); await ready(s);
    const write = mode === "create" ? s.create : s.review;
    write.mockRejectedValueOnce(new TypeError("Synthetic lost compensation response"));
    await s.submit();
    const intent = s.controller.getSnapshot().intent!;
    expect(intent.receipt).toBeNull(); expect(intent.key).toBe(s.key);
    expect(intent.fingerprint).toBe(await inventoryFingerprint(refundId, intent.command, s.key));
    const before = counts(s);
    await Promise.all([s.controller.create([inventoryId(88)], "不允许替换未核实的原操作"), s.controller.review(compensationId, "reject", "不允许替换未核实的原复核"), s.controller.open(inventoryId(98)), s.controller.refresh(), s.controller.next(), s.controller.previous()]);
    s.controller.close(); expect(counts(s)).toEqual(before); expect(s.controller.getSnapshot().intent).toBe(intent);
    const retry = s.controller.retry(), duplicate = s.controller.retry(); await Promise.all([retry, duplicate]); await flush();
    expect(write).toHaveBeenCalledTimes(2); expect(write.mock.calls[1]).toEqual(write.mock.calls[0]);
    expect(s.makeKey).toHaveBeenCalledTimes(1); expect(s.controller.getSnapshot().intent).toBeNull();
  });

  it("copies selected order items before asynchronous preflight instead of retaining a mutable input array", async () => {
    const s = scenario(); await ready(s);
    const ids = [...createCommand.orderItemIds].reverse();
    const pending = s.controller.create(ids, ` ${createCommand.reason} `); ids.splice(0, ids.length, inventoryId(90));
    await pending; await flush();
    expect(s.create).toHaveBeenCalledWith(inventoryDetail, createCommand, createKey);
  });

  it.each([400, 401, 403, 404, 409, 422])("clears an initial explicit %i rejection without claiming success", async status => {
    const s = scenario(); await ready(s); s.create.mockRejectedValueOnce(rejection(status));
    await s.submit();
    expect(s.controller.getSnapshot()).toMatchObject({ intent: null, busy: "", notice: "" });
    expect(s.proof).not.toHaveBeenCalled(); await s.controller.retry(); expect(s.create).toHaveBeenCalledTimes(1);
  });

  it("retains the original unknown intent when a same-key retry returns 409", async () => {
    const s = scenario(); await ready(s);
    s.create.mockRejectedValueOnce(new TypeError("Synthetic unknown outcome")).mockRejectedValueOnce(rejection(409));
    await s.submit(); const intent = s.controller.getSnapshot().intent; await s.controller.retry();
    expect(s.controller.getSnapshot().intent).toBe(intent); expect(s.create.mock.calls[1]).toEqual(s.create.mock.calls[0]);
    expect(s.controller.getSnapshot().actionError).toContain("原内容和操作编号已保留");
  });

  it.each(["proof", "detail"] as const)("uses only reads after a valid receipt and failed %s, even after manage permission is revoked", async stage => {
    const s = scenario(); await ready(s);
    if (stage === "proof") s.proof.mockRejectedValueOnce(new TypeError("Synthetic proof timeout"));
    else s.read.mockResolvedValueOnce(s.original).mockRejectedValueOnce(new TypeError("Synthetic detail timeout"));
    await s.submit();
    expect(s.controller.getSnapshot().intent?.receipt).toEqual(s.receipt);
    expect(s.controller.getSnapshot().actionError).toContain("不会再次提交");
    s.access.mockResolvedValue({ userId: s.actor, canManage: false });
    await s.controller.retry(); await flush();
    expect(s.create).toHaveBeenCalledTimes(1); expect(s.review).not.toHaveBeenCalled(); expect(s.proof).toHaveBeenCalledTimes(2);
    expect(s.controller.getSnapshot()).toMatchObject({ access: { canManage: false }, intent: null, detail: s.authority });
  });

  it("keeps an unknown original intent when read-only recovery has no proof yet, without replaying the write", async () => {
    const s = scenario(); await ready(s); s.create.mockRejectedValueOnce(new TypeError("Synthetic unknown outcome"));
    await s.submit(); const intent = s.controller.getSnapshot().intent;
    s.access.mockResolvedValue({ userId: s.actor, canManage: false }); s.proof.mockRejectedValueOnce(rejection(404));
    await s.controller.retry();
    expect(s.create).toHaveBeenCalledTimes(1); expect(s.proof).toHaveBeenCalledWith(refundId, createKey);
    expect(s.controller.getSnapshot().intent).toBe(intent); expect(s.controller.getSnapshot().actionError).toContain("原内容和操作编号已保留");
  });

  it.each(["create", "approve", "reject"] as const)("recovers an unknown %s result from proof and exact original-command history after manage revocation", async mode => {
    const s = scenario(mode); await ready(s);
    const write = mode === "create" ? s.create : s.review;
    write.mockRejectedValueOnce(new TypeError("Synthetic response lost after possible commit"));
    await s.submit(); expect(s.controller.getSnapshot().intent?.receipt).toBeNull();
    s.access.mockResolvedValue({ userId: s.actor, canManage: false });
    const recovery = s.controller.retry(), duplicate = s.controller.retry(); await Promise.all([recovery, duplicate]); await flush();
    expect(write).toHaveBeenCalledTimes(1); expect(s.proof).toHaveBeenCalledTimes(1); expect(s.makeKey).toHaveBeenCalledTimes(1);
    expect(s.proof).toHaveBeenCalledWith(refundId, s.key);
    expect(s.controller.getSnapshot()).toMatchObject({ detail: s.authority, intent: null, access: { canManage: false } });
    expect(s.controller.getSnapshot().notice).toContain("已核对本次补偿");
  });

  for (const mode of ["create", "approve"] as const) {
    it.each(["proof hash", "proof compensation", "record command"] as const)(`does not confirm read-only unknown ${mode} recovery with mismatched %s`, async mismatch => {
      const s = scenario(mode); await ready(s);
      const write = mode === "create" ? s.create : s.review;
      write.mockRejectedValueOnce(new TypeError("Synthetic unknown outcome"));
      await s.submit(); const intent = s.controller.getSnapshot().intent;
      s.access.mockResolvedValue({ userId: s.actor, canManage: false });
      const validProof = s.proof.getMockImplementation()!;
      if (mismatch !== "record command") s.proof.mockImplementationOnce(async (...args) => ({ ...await validProof(...args), ...(mismatch === "proof hash" ? { requestFingerprint: "f".repeat(64) } : { compensationId: inventoryId(98) }) }));
      else {
        const note = "另一项操作的说明不能替代原操作";
        const altered = mode === "create" ? { ...pendingCompensation, reason: note, events: [{ ...pendingCompensation.events[0]!, note }] } : { ...approvedCompensation, reviewNote: note, events: [approvedCompensation.events[0]!, { ...approvedCompensation.events[1]!, note }] };
        s.read.mockResolvedValueOnce({ ...s.authority, inventoryCompensations: [altered] });
      }
      await s.controller.retry();
      expect(write).toHaveBeenCalledTimes(1); expect(s.controller.getSnapshot().intent).toBe(intent);
      expect(s.controller.getSnapshot()).toMatchObject({ detail: s.original, notice: "" });
      expect(s.controller.getSnapshot().actionError).not.toBe("");
      await s.controller.retry(); await flush();
      expect(write).toHaveBeenCalledTimes(1); expect(s.controller.getSnapshot().intent).toBeNull();
    });
  }

  it.each(["preflight", "immediately before write"] as const)("sends no POST when manage permission is revoked %s", async stage => {
    const s = scenario(); await ready(s);
    if (stage === "preflight") s.access.mockResolvedValueOnce({ userId: s.actor, canManage: false });
    else s.access.mockResolvedValueOnce({ userId: s.actor, canManage: true }).mockResolvedValueOnce({ userId: s.actor, canManage: false });
    await s.submit();
    expect(s.create).not.toHaveBeenCalled(); expect(s.review).not.toHaveBeenCalled(); expect(s.proof).not.toHaveBeenCalled();
    expect(s.controller.getSnapshot()).toMatchObject({ intent: null, notice: "", busy: "" });
    expect(s.controller.getSnapshot().actionError).toContain("权限");
  });

  it.each(["hash", "key", "refund", "action"] as const)("does not accept a mismatched proof %s or release the received receipt", async mismatch => {
    const s = scenario(); await ready(s); const valid = s.proof.getMockImplementation()!;
    s.proof.mockImplementationOnce(async (...args) => {
      const proof = await valid(...args), changes: Record<typeof mismatch, Partial<InventoryProof>> = { hash: { requestFingerprint: "f".repeat(64) }, key: { idempotencyKey: reviewKey }, refund: { refundId: inventoryId(99) }, action: { action: "approve" } };
      return { ...proof, ...changes[mismatch] };
    });
    await s.submit(); expect(s.read).toHaveBeenCalledTimes(2);
    expect(s.controller.getSnapshot().intent?.receipt).toEqual(s.receipt); expect(s.controller.getSnapshot().notice).toBe("");
    await s.controller.retry(); await flush(); expect(s.create).toHaveBeenCalledTimes(1); expect(s.controller.getSnapshot().intent).toBeNull();
  });

  it.each(["missing record", "missing event", "changed reason", "changed items"] as const)("requires matching compensation history after receipt: %s", async mutation => {
    const s = scenario(); await ready(s);
    const bad: RefundInventoryEffectDetail = mutation === "missing record" ? inventoryDetail : {
      ...inventoryPending, inventoryCompensations: [{ ...pendingCompensation,
        ...(mutation === "missing event" ? { events: [] } : mutation === "changed reason" ? { reason: "与原申请不一致的原因" } : { items: [pendingCompensation.items[0]!] }),
      }],
    };
    s.read.mockResolvedValueOnce(s.original).mockResolvedValueOnce(bad);
    await s.submit(); expect(s.controller.getSnapshot().intent?.receipt).toEqual(s.receipt);
    expect(s.controller.getSnapshot()).toMatchObject({ detail: s.original, notice: "" });
    await s.controller.retry(); await flush(); expect(s.create).toHaveBeenCalledTimes(1); expect(s.controller.getSnapshot().detail).toEqual(s.authority);
  });

  it("does not accept an approved review until its exact review event appears in history", async () => {
    const s = scenario("approve"); await ready(s);
    s.read.mockResolvedValueOnce(s.original).mockResolvedValueOnce(inventoryPending);
    await s.submit(); expect(s.controller.getSnapshot().intent?.receipt).toEqual(approvedCompensation);
    expect(s.controller.getSnapshot().notice).toBe("");
    await s.controller.retry(); await flush(); expect(s.review).toHaveBeenCalledTimes(1); expect(s.controller.getSnapshot().detail).toEqual(inventoryApproved);
  });

  it.each(["snapshot", "history"] as const)("blocks a changed preflight %s before key creation or POST", async changed => {
    const s = scenario(); await ready(s);
    s.read.mockResolvedValueOnce(changed === "snapshot" ? { ...inventoryDetail, refundAmount: 1 } : inventoryPending);
    await s.submit(); expect(s.makeKey).not.toHaveBeenCalled(); expect(s.create).not.toHaveBeenCalled(); expect(s.proof).not.toHaveBeenCalled();
    expect(s.controller.getSnapshot()).toMatchObject({ intent: null, busy: "", notice: "" });
    expect(s.controller.getSnapshot().actionError).not.toBe("");
  });

  it("retains preflight-confirmed approval as the read floor after refusing an outdated review", async () => {
    const s = scenario("approve"); await ready(s);
    s.read.mockResolvedValueOnce(inventoryApproved);
    await s.submit();
    expect(s.review).not.toHaveBeenCalled(); expect(s.create).not.toHaveBeenCalled(); expect(s.makeKey).not.toHaveBeenCalled();
    expect(s.controller.getSnapshot()).toMatchObject({ detail: inventoryApproved, intent: null, notice: "" });
    expect(s.controller.getSnapshot().actionError).toContain("本次未提交");
    s.controller.close(); s.read.mockResolvedValueOnce(inventoryPending);
    await s.controller.open(refundId);
    expect(s.controller.getSnapshot().detail).toBeNull();
    expect(s.controller.getSnapshot().detailError).toContain("重新读取");
    s.read.mockResolvedValueOnce(inventoryApproved); await s.controller.open(refundId);
    expect(s.controller.getSnapshot()).toMatchObject({ detail: inventoryApproved, detailError: "", detailBusy: false });
    expect(s.review).not.toHaveBeenCalled(); expect(s.create).not.toHaveBeenCalled();
  });

  it.each(["summary", "list"] as const)("preserves the confirmed action result when overview %s refresh fails", async stage => {
    const s = scenario(); await ready(s);
    if (stage === "summary") s.summary.mockRejectedValueOnce(new TypeError("Synthetic summary outage"));
    else s.list.mockRejectedValueOnce(new TypeError("Synthetic list outage"));
    await s.submit(); await flush();
    expect(s.controller.getSnapshot()).toMatchObject({ detail: s.authority, items: [s.authority], intent: null, actionError: "" });
    expect(s.controller.getSnapshot().notice).toContain("已核对本次补偿"); expect(s.controller.getSnapshot().error).toContain("补偿结果已确认");
    await s.controller.retry(); expect(s.create).toHaveBeenCalledTimes(1);
  });
});

describe("inventory controller pages, permission reads and session ownership", () => {
  it("locks repeated next/previous calls in the same frame and commits cursors only on success", async () => {
    const s = scenario(); await s.controller.refresh();
    const nextPage = deferred<RefundInventoryEffectsPage>(); s.list.mockReturnValueOnce(nextPage.promise);
    const next = s.controller.next(); await Promise.all([s.controller.next(), s.controller.previous()]);
    expect(s.list).toHaveBeenCalledTimes(2); expect(s.controller.getSnapshot()).toMatchObject({ cursor: null, history: [], pageBusy: true });
    nextPage.resolve({ ...inventoryPage, items: [], next_cursor: null }); await next;
    expect(s.controller.getSnapshot()).toMatchObject({ cursor: "page-2", history: [null], pageBusy: false });
    const previousPage = deferred<RefundInventoryEffectsPage>(); s.list.mockReturnValueOnce(previousPage.promise);
    const previous = s.controller.previous(); await s.controller.previous(); await flush(); expect(s.list).toHaveBeenCalledTimes(3);
    previousPage.resolve(inventoryPage); await previous;
    expect(s.list.mock.calls.map(call => call[1] ?? null)).toEqual([null, "page-2", null]);
    expect(s.controller.getSnapshot()).toMatchObject({ cursor: null, history: [], items: [inventoryDetail] });
  });

  it("retains the current page when a next-page read fails", async () => {
    const s = scenario(); await s.controller.refresh(); s.list.mockRejectedValueOnce(new TypeError("Synthetic next-page failure"));
    await s.controller.next(); expect(s.controller.getSnapshot()).toMatchObject({ items: [inventoryDetail], cursor: null, history: [], nextCursor: "page-2", pageBusy: false });
    expect(s.controller.getSnapshot().pageError).toContain("网络连接失败");
  });

  it("lets a new filter supersede an old list and summary without restoring the old filter", async () => {
    const s = scenario(), oldPage = deferred<RefundInventoryEffectsPage>(), oldSummary = deferred<typeof inventorySummary>();
    s.list.mockReturnValueOnce(oldPage.promise); s.summary.mockReturnValueOnce(oldSummary.promise);
    const old = s.controller.refresh(); await vi.waitFor(() => expect(s.list).toHaveBeenCalledTimes(1));
    const filter = { ...inventoryFilter, outcome: "all" as const, pendingSlaMinutes: 120 };
    s.list.mockResolvedValueOnce({ ...inventoryPage, items: [] }); s.summary.mockResolvedValueOnce({ ...inventorySummary, pendingSlaMinutes: 120 });
    await s.controller.refresh(filter);
    oldPage.resolve(inventoryPage); oldSummary.resolve(inventorySummary); await old;
    expect(s.controller.getSnapshot()).toMatchObject({ filter, items: [], summary: { pendingSlaMinutes: 120 }, loading: false });
  });

  it("ignores a detail response superseded by a page change or a drawer close", async () => {
    const s = scenario(); await s.controller.refresh();
    for (const nextAction of [() => s.controller.next(), async () => s.controller.close()]) {
      const delayed = deferred<RefundInventoryEffectDetail>(); s.read.mockReturnValueOnce(delayed.promise);
      const pending = s.controller.open(refundId); await vi.waitFor(() => expect(s.controller.getSnapshot().detailBusy).toBe(true));
      await flush(); await nextAction(); delayed.resolve(inventoryDetail); await pending;
      expect(s.controller.getSnapshot()).toMatchObject({ detail: null, detailBusy: false });
    }
  });

  it("does not let an older permission response overwrite the latest read-only grant", async () => {
    const s = scenario(), stale = deferred<InventoryAccess>();
    s.access.mockReturnValueOnce(stale.promise).mockResolvedValueOnce({ userId: s.actor, canManage: false });
    const old = s.controller.open(refundId); await s.controller.open(refundId);
    expect(s.controller.getSnapshot().access?.canManage).toBe(false);
    stale.resolve({ userId: s.actor, canManage: true }); await old;
    expect(s.controller.getSnapshot().access?.canManage).toBe(false);
  });

  it("does not replace a checked newer compensation with an older queue row or detail", async () => {
    const s = scenario(); await s.controller.refresh(); s.read.mockResolvedValueOnce(inventoryApproved); await s.controller.open(refundId);
    await s.controller.refresh(); expect(s.controller.getSnapshot().items).toEqual([inventoryApproved]);
    s.read.mockResolvedValueOnce(inventoryDetail); await s.controller.open(refundId);
    expect(s.controller.getSnapshot().detail).toBeNull(); expect(s.controller.getSnapshot().detailError).toContain("尚未同步");
  });

  for (const finalStatus of ["approved", "rejected"] as const) {
    it.each(["older pending", "conflicting final"] as const)(`preserves known ${finalStatus} when a %s queue row differs only below millisecond precision`, async incoming => {
      const s = scenario();
      const knownTime = "2026-10-04T00:02:00.123900Z", oldTime = "2026-10-04T00:02:00.123100+00:00";
      expect(Date.parse(knownTime)).toBe(Date.parse(oldTime));
      const source = finalStatus === "approved" ? inventoryApproved : inventoryRejected;
      const known: RefundInventoryEffectDetail = { ...source, latestRemediationAt: knownTime, inventoryCompensations: source.inventoryCompensations.map(item => ({
        ...item, updatedAt: knownTime, reviewedAt: knownTime,
        events: item.events.map(event => event.action === "create" ? event : { ...event, createdAt: knownTime }),
      })) };
      s.list.mockResolvedValueOnce({ ...inventoryPage, items: [known], next_cursor: "page-2" }); await s.controller.refresh();
      s.read.mockResolvedValueOnce(known); await s.controller.open(refundId);
      const conflict = finalStatus === "approved" ? inventoryRejected : inventoryApproved;
      const incomingRow = { ...(incoming === "older pending" ? inventoryPending : conflict), latestRemediationAt: oldTime };
      s.list.mockResolvedValueOnce({ ...inventoryPage, items: [incomingRow], next_cursor: null }); await s.controller.next();
      expect(s.controller.getSnapshot().items).toEqual([known]);
      if (incoming === "older pending") expect(s.controller.getSnapshot().pageError).toBe("");
      else {
        expect(s.controller.getSnapshot().pageError).toContain("已确认终态不一致");
        expect(s.controller.getSnapshot()).toMatchObject({ cursor: null, history: [] });
      }
      s.read.mockResolvedValueOnce(known); await s.controller.open(refundId);
      expect(s.controller.getSnapshot().detail).toEqual(known);
      expect(s.create).not.toHaveBeenCalled(); expect(s.review).not.toHaveBeenCalled();
    });
  }

  it("rejects another latest compensation ID at the same attempt count even when its timestamp is newer", async () => {
    const s = scenario();
    s.list.mockResolvedValueOnce({ ...inventoryPage, items: [inventoryApproved], next_cursor: "page-2" }); await s.controller.refresh();
    s.read.mockResolvedValueOnce(inventoryApproved); await s.controller.open(refundId);
    const different = { ...inventoryApproved, latestCompensationId: inventoryId(98), latestRemediationAt: "2026-10-04T00:03:00.000001Z" };
    s.list.mockResolvedValueOnce({ ...inventoryPage, items: [different], next_cursor: null }); await s.controller.next();
    expect(s.controller.getSnapshot()).toMatchObject({ items: [inventoryApproved], cursor: null, history: [] });
    expect(s.controller.getSnapshot().pageError).toContain("已确认申请不一致");
    expect(s.create).not.toHaveBeenCalled(); expect(s.review).not.toHaveBeenCalled();
  });

  it.each(["access", "list", "detail", "preflight", "write", "proof", "authority"] as const)("discards a late %s result after account A → B → A without using the revoked controller", async phase => {
    const s = scenario(), grant = deferred<InventoryAccess>(), page = deferred<RefundInventoryEffectsPage>(), detail = deferred<RefundInventoryEffectDetail>(), receipt = deferred<RefundInventoryCompensation>(), proof = deferred<InventoryProof>();
    let pending: Promise<void>;
    if (phase === "access") { s.access.mockReturnValueOnce(grant.promise); pending = s.controller.refresh(); }
    else if (phase === "list") { s.list.mockReturnValueOnce(page.promise); pending = s.controller.refresh(); await vi.waitFor(() => expect(s.list).toHaveBeenCalledTimes(1)); }
    else if (phase === "detail") { s.read.mockReturnValueOnce(detail.promise); pending = s.controller.open(refundId); await vi.waitFor(() => expect(s.read).toHaveBeenCalledTimes(1)); }
    else {
      await ready(s);
      if (phase === "preflight") s.read.mockReturnValueOnce(detail.promise);
      if (phase === "write") s.create.mockReturnValueOnce(receipt.promise);
      if (phase === "proof") s.proof.mockReturnValueOnce(proof.promise);
      if (phase === "authority") s.read.mockResolvedValueOnce(s.original).mockReturnValueOnce(detail.promise);
      pending = s.submit();
      await vi.waitFor(() => {
        if (phase === "preflight") expect(s.read).toHaveBeenCalledTimes(2);
        if (phase === "write") expect(s.create).toHaveBeenCalledTimes(1);
        if (phase === "proof") expect(s.proof).toHaveBeenCalledTimes(1);
        if (phase === "authority") expect(s.read).toHaveBeenCalledTimes(3);
      });
    }
    const before = counts(s), snapshot = s.controller.getSnapshot(), listener = vi.fn(), unsubscribe = s.controller.subscribe(listener);
    s.leave(); s.returnSameAccount();
    grant.resolve({ userId: s.actor, canManage: true }); page.resolve(inventoryPage); detail.resolve(phase === "authority" ? inventoryPending : inventoryDetail); receipt.resolve(pendingCompensation); proof.resolve(createProof);
    await pending; await flush();
    await Promise.all([s.controller.refresh(), s.controller.open(refundId), s.controller.next(), s.controller.previous(), s.submit(), s.controller.retry()]); s.controller.close();
    expect(s.controller.getSnapshot()).toBe(snapshot); expect(counts(s)).toEqual(before); expect(listener).not.toHaveBeenCalled(); unsubscribe();
  });

  it("notifies subscribers for current state changes and respects unsubscribe", async () => {
    const s = scenario(), listener = vi.fn(), unsubscribe = s.controller.subscribe(listener);
    await s.controller.refresh(); expect(listener).toHaveBeenCalled(); const count = listener.mock.calls.length;
    unsubscribe(); await s.controller.open(refundId); expect(listener).toHaveBeenCalledTimes(count);
  });
});
