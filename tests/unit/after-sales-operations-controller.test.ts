// @vitest-environment node
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOperationsController } from "../../src/app/features/after-sales/operationsController";
import type { OperationsClient } from "../../src/app/features/after-sales/operationsClient";
import { normalizeOperationCommand, operationFingerprint, type OperationInput, type OperationProof, type OperationRole } from "../../src/app/features/after-sales/operationsContract";
import type { AfterSalePage, AfterSaleRequest } from "../../src/app/features/after-sales/types";
import { ApiRequestError } from "../../src/app/services/httpClient";

const id = "c1500000-0000-4000-8000-000000000001";
const orderId = "c1500000-0000-4000-8000-000000000002";
const fulfillmentId = "c1500000-0000-4000-8000-000000000003";
const key = "c1500000-0000-4000-8000-000000000004";
const otherId = "c1500000-0000-4000-8000-000000000099";
const created = "2026-10-04T00:00:00.000Z", changed = "2026-10-04T00:00:01.000Z";
const input: OperationInput = { action: "accept", note: "已核对订单和用户说明", approvedAmount: "", carrier: "", trackingNo: "" };
function row(overrides: Partial<AfterSaleRequest> = {}): AfterSaleRequest {
  return { id, request_no: "AS-CONTROLLER-15", order_id: orderId, fulfillment_id: fulfillmentId, request_type: "refund_only", status: "pending_merchant", reason: "合成售后问题", requested_amount: 20, approved_amount: null, version: 1, created_at: created, updated_at: created, response_due_at: null, store_name: "合成测试店铺", fulfillment_status: "paid", ...overrides };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function scenario(role: OperationRole = "merchant", original = row(), receipt: AfterSaleRequest = { ...original, status: "pending_platform", version: original.version + 1, updated_at: changed }) {
  let current = true;
  const list = vi.fn<OperationsClient["list"]>().mockResolvedValue({ items: [original], next_cursor: "page-2" });
  const write = vi.fn<OperationsClient["write"]>().mockResolvedValue(receipt);
  const read = vi.fn<OperationsClient["read"]>().mockImplementation(async () => write.mock.calls.length ? receipt : original);
  const proof = vi.fn<OperationsClient["proof"]>().mockImplementation(async (requestId, operationKey) => {
    const command = write.mock.calls.at(-1)?.[1];
    if (!command) throw new Error("Synthetic proof requested without a submitted command");
    return { idempotency_key: operationKey, request_id: requestId, request_fingerprint: await operationFingerprint(role, requestId, command, operationKey), kind: command.action === "prepare_refund" || command.action === "retry_refund" ? "refund_command" : "transition", created_at: receipt.updated_at };
  });
  const createKey = vi.fn(() => key), api: OperationsClient = { role, list, read, write, proof };
  const controller = createOperationsController(api, () => current, createKey);
  return { controller, api, list, read, write, proof, createKey, original, receipt, leave: () => { current = false; } };
}
async function ready(s: ReturnType<typeof scenario>, action: OperationInput["action"] = "accept") {
  await s.controller.refresh();
  await s.controller.review(s.original, action);
  expect(s.controller.getSnapshot().action).toBe(action);
}
function rejection(status: number) { return new ApiRequestError("Synthetic request rejected", status, "SYNTHETIC_REJECTION", "synthetic-trace"); }
beforeEach(() => { vi.stubGlobal("crypto", webcrypto); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("after-sales operations controller submission authority", () => {
  it("locks synchronous double-clicks before preflight and verifies proof plus current detail before success", async () => {
    const s = scenario(); await ready(s);
    const events: string[] = [];
    s.read.mockImplementation(async () => { events.push(s.write.mock.calls.length ? "authority" : "preflight"); return s.write.mock.calls.length ? s.receipt : s.original; });
    const validProof = s.proof.getMockImplementation()!;
    s.write.mockImplementation(async () => { events.push("write"); return s.receipt; });
    s.proof.mockImplementation(async (...args) => { events.push("proof"); return validProof(...args); });
    const first = s.controller.submit(input), duplicate = s.controller.submit(input);
    expect(s.controller.getSnapshot().busy).toBe(true);
    await Promise.all([first, duplicate]);
    expect(events).toEqual(["preflight", "write", "proof", "authority"]);
    expect(s.write).toHaveBeenCalledTimes(1); expect(s.createKey).toHaveBeenCalledTimes(1);
    expect(s.write).toHaveBeenCalledWith(s.original, normalizeOperationCommand("merchant", s.original, input), key);
    expect(s.controller.getSnapshot()).toMatchObject({ selected: s.receipt, items: [s.receipt], action: null, busy: false, intent: null });
    expect(s.controller.getSnapshot().notice).toContain("已核对本次操作记录");
  });

  it("retains an immutable command and key after an unknown result, blocks edits/navigation, and retries that exact command once", async () => {
    const s = scenario(); await ready(s);
    s.write.mockRejectedValueOnce(new TypeError("Synthetic lost write response"));
    const editable = { ...input, note: `  ${input.note}  ` };
    const pending = s.controller.submit(editable);
    editable.note = "不能替代原操作的新说明";
    await pending;
    const intent = s.controller.getSnapshot().intent!;
    expect(intent).toMatchObject({ key, receipt: null, command: { note: input.note } });
    expect(intent.fingerprint).toBe(await operationFingerprint("merchant", id, intent.command, key));
    const counts = [s.list.mock.calls.length, s.read.mock.calls.length, s.write.mock.calls.length];
    await Promise.all([s.controller.submit(editable), s.controller.review(row({ id: otherId }), "reject"), s.controller.refresh(), s.controller.next(), s.controller.previous()]);
    s.controller.close();
    expect([s.list.mock.calls.length, s.read.mock.calls.length, s.write.mock.calls.length]).toEqual(counts);
    expect(s.controller.getSnapshot().intent).toBe(intent);
    const retry = s.controller.retry(), duplicate = s.controller.retry();
    expect(s.controller.getSnapshot().busy).toBe(true);
    await Promise.all([retry, duplicate]);
    expect(s.write).toHaveBeenCalledTimes(2); expect(s.write.mock.calls[1]).toEqual(s.write.mock.calls[0]);
    expect(s.createKey).toHaveBeenCalledTimes(1); expect(s.controller.getSnapshot().intent).toBeNull();
  });

  it.each([400, 401, 403, 404, 409, 422])("unlocks a first explicit %i rejection without claiming a receipt", async status => {
    const s = scenario(); await ready(s); s.write.mockRejectedValueOnce(rejection(status));
    await s.controller.submit(input);
    expect(s.controller.getSnapshot()).toMatchObject({ busy: false, intent: null, notice: "" });
    expect(s.controller.getSnapshot().detailError).toContain("重读详情");
    expect(s.proof).not.toHaveBeenCalled();
    await s.controller.retry(); expect(s.write).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403, 409, 422])("keeps the original unknown intent when its same-key retry later receives %i", async status => {
    const s = scenario(); await ready(s);
    s.write.mockRejectedValueOnce(new TypeError("Synthetic unknown write outcome")).mockRejectedValueOnce(rejection(status));
    await s.controller.submit(input);
    const intent = s.controller.getSnapshot().intent;
    await s.controller.retry();
    expect(s.controller.getSnapshot().intent).toBe(intent);
    expect(s.controller.getSnapshot().detailError).toContain("结果未确认");
    expect(s.write.mock.calls[1]).toEqual(s.write.mock.calls[0]);
    expect(s.proof).not.toHaveBeenCalled(); expect(s.createKey).toHaveBeenCalledTimes(1);
  });

  it.each(["proof", "authority"] as const)("after a valid receipt, a failed %s read permits only GET verification on retry", async failedRead => {
    const s = scenario(); await ready(s);
    if (failedRead === "proof") s.proof.mockRejectedValueOnce(rejection(403));
    else s.read.mockResolvedValueOnce(s.original).mockRejectedValueOnce(new TypeError("Synthetic authority timeout"));
    await s.controller.submit(input);
    expect(s.controller.getSnapshot().intent?.receipt).toEqual(s.receipt);
    expect(s.controller.getSnapshot().notice).toBe("");
    expect(s.controller.getSnapshot().detailError).toContain("不会重复提交");
    await s.controller.retry();
    expect(s.write).toHaveBeenCalledTimes(1); expect(s.proof).toHaveBeenCalledTimes(2);
    expect(s.controller.getSnapshot()).toMatchObject({ intent: null, selected: s.receipt });
  });

  it.each(["fingerprint", "request", "key", "kind"] as const)("rejects a mismatched proof %s before accepting an authority read", async mismatch => {
    const s = scenario(); await ready(s);
    const validProof = s.proof.getMockImplementation()!;
    s.proof.mockImplementationOnce(async (...args) => {
      const value = await validProof(...args);
      const changes: Record<typeof mismatch, Partial<OperationProof>> = { fingerprint: { request_fingerprint: "0".repeat(64) }, request: { request_id: otherId }, key: { idempotency_key: otherId }, kind: { kind: "refund_command" } };
      return { ...value, ...changes[mismatch] };
    });
    await s.controller.submit(input);
    expect(s.read).toHaveBeenCalledTimes(2); // Review and preflight; proof failure stops the success read.
    expect(s.controller.getSnapshot()).toMatchObject({ selected: s.original, notice: "" });
    expect(s.controller.getSnapshot().intent?.receipt).toEqual(s.receipt);
    await s.controller.retry();
    expect(s.write).toHaveBeenCalledTimes(1); expect(s.controller.getSnapshot().intent).toBeNull();
  });

  it("rejects an authority version older than the write receipt and retries verification without resubmitting", async () => {
    const original = row(), receipt = row({ version: 3, status: "pending_platform", updated_at: changed });
    const s = scenario("merchant", original, receipt); await ready(s);
    s.read.mockResolvedValueOnce(original).mockResolvedValueOnce({ ...receipt, version: 2 });
    await s.controller.submit(input);
    expect(s.controller.getSnapshot()).toMatchObject({ selected: original, notice: "" });
    expect(s.controller.getSnapshot().intent?.receipt).toEqual(receipt);
    await s.controller.retry();
    expect(s.write).toHaveBeenCalledTimes(1); expect(s.controller.getSnapshot().selected).toEqual(receipt);
  });

  it.each([
    ["version", { version: 2 }], ["status", { status: "pending_platform" }], ["approved amount", { approved_amount: 10 }],
    ["order", { order_id: otherId }], ["fulfillment", { fulfillment_id: otherId }], ["reason", { reason: "服务端已变更的说明" }],
    ["requested amount", { requested_amount: 19 }],
  ] satisfies readonly (readonly [string, Partial<AfterSaleRequest>])[])("blocks a changed preflight %s before key creation or write", async (_field, changes) => {
    const s = scenario(); await ready(s); s.read.mockResolvedValueOnce({ ...s.original, ...changes });
    await s.controller.submit(input);
    expect(s.write).not.toHaveBeenCalled(); expect(s.proof).not.toHaveBeenCalled(); expect(s.createKey).not.toHaveBeenCalled();
    expect(s.controller.getSnapshot()).toMatchObject({ action: null, intent: null, busy: false, notice: "" });
    expect(s.controller.getSnapshot().detailError).toContain("本次未提交");
  });

  it("rejects a changed action or invalid form before even reading preflight", async () => {
    const s = scenario(); await ready(s); const reads = s.read.mock.calls.length;
    await s.controller.submit({ ...input, action: "reject" });
    await s.controller.submit({ ...input, note: " " });
    expect(s.read).toHaveBeenCalledTimes(reads); expect(s.write).not.toHaveBeenCalled(); expect(s.createKey).not.toHaveBeenCalled();
    expect(s.controller.getSnapshot().intent).toBeNull();
  });

  it.each(["prepare_refund", "retry_refund"] as const)("reports verified %s processing without claiming the refund has arrived", async action => {
    const original = row({ status: action === "prepare_refund" ? "approved_pending_refund" : "refund_failed", approved_amount: 20 });
    const receipt = { ...original, status: "refund_processing" as const, version: 2, updated_at: changed };
    const s = scenario("platform", original, receipt); await ready(s, action);
    await s.controller.submit({ ...input, action });
    expect(s.controller.getSnapshot()).toMatchObject({ selected: receipt, intent: null });
    expect(s.controller.getSnapshot().notice).toContain("退款是否到账以支付渠道结果为准");
    expect(s.proof).toHaveBeenCalledWith(id, key);
  });
});

describe("after-sales operations controller reads and lifecycle", () => {
  it("locks same-frame pagination calls and commits cursor/history only after the selected page succeeds", async () => {
    const s = scenario(), firstPage = deferred<AfterSalePage>(); s.list.mockReturnValueOnce(firstPage.promise);
    const first = s.controller.refresh(); await Promise.all([s.controller.refresh(), s.controller.next(), s.controller.previous()]);
    expect(s.list).toHaveBeenCalledTimes(1);
    firstPage.resolve({ items: [s.original], next_cursor: "page-2" }); await first;
    const secondPage = deferred<AfterSalePage>(); s.list.mockReturnValueOnce(secondPage.promise);
    const next = s.controller.next(); await Promise.all([s.controller.next(), s.controller.previous(), s.controller.refresh()]);
    expect(s.list).toHaveBeenCalledTimes(2); expect(s.controller.getSnapshot()).toMatchObject({ cursor: null, history: [], pageBusy: true });
    secondPage.resolve({ items: [row({ id: otherId })], next_cursor: "page-3" }); await next;
    expect(s.controller.getSnapshot()).toMatchObject({ cursor: "page-2", history: [null], pageBusy: false });
    const previousPage = deferred<AfterSalePage>(); s.list.mockReturnValueOnce(previousPage.promise);
    const previous = s.controller.previous(); await s.controller.previous();
    expect(s.list).toHaveBeenCalledTimes(3); expect(s.list.mock.calls.map(call => call[0])).toEqual([null, "page-2", null]);
    previousPage.resolve({ items: [s.original], next_cursor: "page-2" }); await previous;
    expect(s.controller.getSnapshot()).toMatchObject({ cursor: null, history: [], items: [s.original] });
  });

  it("keeps the current page and cursor when the next page fails", async () => {
    const s = scenario(); await s.controller.refresh(); s.list.mockRejectedValueOnce(new TypeError("Synthetic list failure"));
    await s.controller.next();
    expect(s.controller.getSnapshot()).toMatchObject({ items: [s.original], nextCursor: "page-2", cursor: null, history: [], pageBusy: false, error: "" });
    expect(s.controller.getSnapshot().pageError).toContain("网络连接失败");
  });

  it("does not let a late list overwrite the newer version just verified by review", async () => {
    const s = scenario(), pendingPage = deferred<AfterSalePage>(), newer = row({ version: 3, updated_at: changed });
    s.list.mockReturnValueOnce(pendingPage.promise); const loading = s.controller.refresh();
    s.read.mockResolvedValueOnce(newer); await s.controller.review(s.original, "accept");
    pendingPage.resolve({ items: [s.original], next_cursor: null }); await loading;
    expect(s.controller.getSnapshot()).toMatchObject({ items: [newer], selected: newer, action: "accept" });
  });

  it("does not roll a verified action result back when a later list is stale", async () => {
    const s = scenario(); await ready(s); await s.controller.submit(input); await s.controller.refresh();
    expect(s.controller.getSnapshot().items).toEqual([s.receipt]);
    s.read.mockResolvedValueOnce(s.original); await s.controller.review(s.original, null);
    expect(s.controller.getSnapshot().selected).toBeNull();
    expect(s.controller.getSnapshot().detailError).toContain("尚未同步");
  });

  it.each(["status", "approved_amount"] as const)("rejects a same-version list conflict in %s after verified detail", async field => {
    const s = scenario(), verified = row({ version: 2, updated_at: changed });
    await s.controller.refresh(); s.read.mockResolvedValueOnce(verified); await s.controller.review(s.original, null);
    const conflict = field === "status" ? { ...verified, status: "rejected" as const } : { ...verified, approved_amount: 1 };
    s.list.mockResolvedValueOnce({ items: [conflict], next_cursor: null }); await s.controller.refresh();
    expect(s.controller.getSnapshot().items).toEqual([verified]); expect(s.controller.getSnapshot().error).not.toBe("");
  });

  it("rejects an older detail and refuses an operation no longer allowed by the current state", async () => {
    const s = scenario(); s.read.mockResolvedValueOnce(row()); await s.controller.review(row({ version: 2 }), "accept");
    expect(s.controller.getSnapshot()).toMatchObject({ selected: null, action: null });
    expect(s.controller.getSnapshot().detailError).toContain("尚未同步");
    s.read.mockResolvedValueOnce(s.receipt); await s.controller.review(s.original, "accept");
    expect(s.controller.getSnapshot()).toMatchObject({ selected: s.receipt, action: null });
    expect(s.controller.getSnapshot().detailError).toContain("状态已变化");
    await s.controller.submit(input); expect(s.write).not.toHaveBeenCalled();
  });

  it("keeps only the newest review and prevents a closed drawer's late read from reopening it", async () => {
    const s = scenario(), old = deferred<AfterSaleRequest>(), newer = deferred<AfterSaleRequest>();
    const other = row({ id: otherId, request_no: "AS-CONTROLLER-OTHER" });
    s.read.mockReturnValueOnce(old.promise).mockReturnValueOnce(newer.promise);
    const first = s.controller.review(s.original, "accept"), second = s.controller.review(other, null);
    newer.resolve(other); await second; old.resolve(s.original); await first;
    expect(s.controller.getSnapshot().selected).toEqual(other);
    const closing = deferred<AfterSaleRequest>(); s.read.mockReturnValueOnce(closing.promise);
    const pending = s.controller.review(s.original, null); s.controller.close(); closing.resolve(s.original); await pending;
    expect(s.controller.getSnapshot()).toMatchObject({ selected: null, action: null, detailBusy: false });
  });

  it.each(["list", "review", "preflight", "write", "proof", "authority"] as const)("ignores a late old-session %s receipt and sends no subsequent request", async phase => {
    const s = scenario(), value = deferred<AfterSaleRequest>(), page = deferred<AfterSalePage>(), proof = deferred<OperationProof>();
    let pending: Promise<void>;
    if (phase === "list") { s.list.mockReturnValueOnce(page.promise); pending = s.controller.refresh(); }
    else if (phase === "review") { s.read.mockReturnValueOnce(value.promise); pending = s.controller.review(s.original, "accept"); }
    else {
      await ready(s);
      if (phase === "preflight") s.read.mockReturnValueOnce(value.promise);
      if (phase === "write") s.write.mockReturnValueOnce(value.promise);
      if (phase === "proof") s.proof.mockReturnValueOnce(proof.promise);
      if (phase === "authority") s.read.mockResolvedValueOnce(s.original).mockReturnValueOnce(value.promise);
      pending = s.controller.submit(input);
      await vi.waitFor(() => {
        if (phase === "preflight") expect(s.read).toHaveBeenCalledTimes(2);
        if (phase === "write") expect(s.write).toHaveBeenCalledTimes(1);
        if (phase === "proof") expect(s.proof).toHaveBeenCalledTimes(1);
        if (phase === "authority") expect(s.read).toHaveBeenCalledTimes(3);
      });
    }
    const snapshot = s.controller.getSnapshot(), calls = [s.list.mock.calls.length, s.read.mock.calls.length, s.write.mock.calls.length, s.proof.mock.calls.length];
    const notify = vi.fn(), unsubscribe = s.controller.subscribe(notify); s.leave();
    value.resolve(phase === "preflight" || phase === "review" ? s.original : s.receipt);
    page.resolve({ items: [s.original], next_cursor: null });
    proof.resolve({ idempotency_key: key, request_id: id, request_fingerprint: await operationFingerprint("merchant", id, normalizeOperationCommand("merchant", s.original, input), key), kind: "transition", created_at: changed });
    await pending;
    await Promise.all([s.controller.refresh(), s.controller.next(), s.controller.previous(), s.controller.review(s.original, "accept"), s.controller.submit(input), s.controller.retry()]); s.controller.close();
    expect(s.controller.getSnapshot()).toBe(snapshot); expect(notify).not.toHaveBeenCalled();
    expect([s.list.mock.calls.length, s.read.mock.calls.length, s.write.mock.calls.length, s.proof.mock.calls.length]).toEqual(calls);
    unsubscribe();
  });

  it("publishes snapshots to subscribers and stops notifications after unsubscribe", async () => {
    const s = scenario(), listener = vi.fn(), unsubscribe = s.controller.subscribe(listener);
    const before = s.controller.getSnapshot(); await s.controller.refresh();
    expect(listener).toHaveBeenCalled(); expect(s.controller.getSnapshot()).not.toBe(before);
    unsubscribe(); const count = listener.mock.calls.length; await s.controller.review(s.original, null);
    expect(listener).toHaveBeenCalledTimes(count);
  });
});
