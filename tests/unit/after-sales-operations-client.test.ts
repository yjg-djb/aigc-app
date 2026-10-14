import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterSaleFingerprint, normalizeAfterSaleAction } from "../../server/context/after-sales";
import { createOperationsClient } from "../../src/app/features/after-sales/operationsClient";
import { assertOperationAuthority, assertOperationProof, assertOperationReceipt, decodeOperationPage, decodeOperationProof, decodeOperationRequest, normalizeOperationCommand, operationActions, operationFingerprint, type OperationInput, type OperationProof } from "../../src/app/features/after-sales/operationsContract";
import type { AfterSaleRequest } from "../../src/app/features/after-sales/types";
import { ApiRequestError, setApiSessionRecoveryProvider } from "../../src/app/services/httpClient";

const id = "b1500000-0000-4000-8000-000000000001", orderId = "b1500000-0000-4000-8000-000000000002", fulfillmentId = "b1500000-0000-4000-8000-000000000003", key = "b1500000-0000-4000-8000-000000000004", foreign = "b1500000-0000-4000-8000-000000000099";
const created = "2026-10-04T00:00:00.000Z", changed = "2026-10-04T00:00:01.000Z";
const original: AfterSaleRequest = { id, request_no: "AS-TEST-15", order_id: orderId, fulfillment_id: fulfillmentId, request_type: "refund_only", status: "pending_merchant", reason: "需要核实的售后问题", requested_amount: 20, approved_amount: null, version: 1, created_at: created, updated_at: created, response_due_at: null, return_due_at: null, refund_due_at: null, refund_confirmed_at: null, resolved_at: null, store_name: "测试店铺", fulfillment_status: "paid" };
const receipt: AfterSaleRequest = { ...original, status: "pending_platform", version: 2, updated_at: changed };
const input: OperationInput = { action: "accept", note: "已核对用户说明和订单", approvedAmount: "", carrier: "", trackingNo: "" };
const command = normalizeOperationCommand("merchant", original, input);
const proof: OperationProof = { idempotency_key: key, request_id: id, request_fingerprint: "a".repeat(64), kind: "transition", created_at: changed };
function response(value: unknown, headers: Record<string, string> = {}) { return new Response(JSON.stringify(value), { headers }); }
function transport(role: "merchant" | "platform" = "merchant") {
  let active = true;
  const calls: { path: string; init?: RequestInit }[] = [], respond = vi.fn(async (_path: string, init?: RequestInit) => response(init?.method === "POST" ? receipt : original, { "X-Idempotency-Key": key, "X-Idempotency-Replayed": "false" }));
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => { const path = new URL(url, "https://example.test").pathname; calls.push({ path, init }); return respond(path, init); });
  return { api: createOperationsClient({ accessToken: "synthetic-operations-token", isCurrent: () => active }, role), calls, respond, leave: () => { active = false; } };
}
beforeEach(() => { vi.stubGlobal("crypto", webcrypto); });
afterEach(() => { vi.unstubAllGlobals(); setApiSessionRecoveryProvider(null); });

describe("management after-sales operation contracts", () => {
  it("projects requests through the shared consumer-grade decoder without private data", () => {
    expect(decodeOperationRequest({ ...original, user_id: "private", store_id: "private", after_sale_events: ["private"] })).toEqual(original);
    for (const value of [{ ...original, requested_amount: "20" }, { ...original, requested_amount: 0.001 }, { ...original, approved_amount: 21 }, { ...original, version: 0 }, { ...original, updated_at: "bad" }]) expect(() => decodeOperationRequest(value)).toThrow();
    expect(() => decodeOperationRequest(original, foreign)).toThrow();
  });
  it("rejects duplicate, oversized, malformed and self-repeating pages", () => {
    expect(decodeOperationPage({ items: [original], next_cursor: null }, null)).toEqual({ items: [original], next_cursor: null });
    for (const page of [{ items: [original, original], next_cursor: null }, { items: Array.from({ length: 21 }, () => original), next_cursor: null }, { items: [original] }, { items: [], next_cursor: "next" }, { items: [original], next_cursor: "old" }, { items: [original], next_cursor: "x".repeat(2001) }, { items: [original], next_cursor: "?bad" }]) expect(() => decodeOperationPage(page, "old")).toThrow();
  });
  it("lists only role and state permitted actions", () => {
    expect(operationActions("merchant", original)).toEqual(["accept", "request_evidence", "reject"]);
    expect(operationActions("platform", original)).toEqual([]);
    expect(operationActions("platform", receipt)).toEqual(["approve", "reject"]);
    expect(operationActions("merchant", { ...original, status: "replacement_pending" })).toEqual(["ship_replacement"]);
    expect(() => normalizeOperationCommand("platform", original, input)).toThrow();
  });
  it("validates notes, exact approval amounts and the requested amount ceiling", () => {
    expect(normalizeOperationCommand("platform", receipt, { ...input, action: "approve", note: ` ${input.note} `, approvedAmount: " 12.35 " })).toMatchObject({ note: input.note, approvedAmount: 12.35 });
    expect(normalizeOperationCommand("platform", receipt, { ...input, action: "approve", approvedAmount: "0" }).approvedAmount).toBe(0);
    for (const approvedAmount of ["", "-1", "1e1", "1.111", "20.01", "9007199254740992"]) expect(() => normalizeOperationCommand("platform", receipt, { ...input, action: "approve", approvedAmount })).toThrow();
    for (const note of ["", "短", "x".repeat(1001)]) expect(() => normalizeOperationCommand("merchant", original, { ...input, action: "reject", note })).toThrow();
  });
  it("requires shipping details and excludes unrelated form fields from other commands", () => {
    const row = { ...original, status: "replacement_pending" as const };
    expect(normalizeOperationCommand("merchant", row, { ...input, action: "ship_replacement", carrier: " 测试快递 ", trackingNo: " TEST-12345 " })).toMatchObject({ logistics: { carrier: "测试快递", trackingNo: "TEST-12345" }, approvedAmount: null });
    expect(() => normalizeOperationCommand("merchant", row, { ...input, action: "ship_replacement" })).toThrow();
    expect(normalizeOperationCommand("merchant", original, { ...input, carrier: "old", trackingNo: "old", approvedAmount: "10" })).toEqual(command);
  });
  it("requires original request identity and a newer receipt", () => {
    expect(() => assertOperationReceipt(original, receipt)).not.toThrow();
    for (const row of [original, { ...receipt, id: foreign }, { ...receipt, order_id: foreign }, { ...receipt, fulfillment_id: foreign }, { ...receipt, requested_amount: 19 }, { ...receipt, updated_at: "2026-10-03T00:00:00.000Z" }]) expect(() => assertOperationReceipt(original, row)).toThrow();
    expect(() => assertOperationReceipt(original, { ...receipt, status: "refund_confirmed", version: 5 })).not.toThrow();
  });
  it("checks minimal proof scope, digest and command kind", () => {
    expect(decodeOperationProof({ ...proof, actor_id: "private" })).toEqual(proof);
    expect(() => assertOperationProof(proof, id, key, proof.request_fingerprint, command)).not.toThrow();
    for (const row of [{ ...proof, request_id: foreign }, { ...proof, idempotency_key: foreign }, { ...proof, request_fingerprint: "b".repeat(64) }, { ...proof, kind: "refund_command" as const }]) expect(() => assertOperationProof(row, id, key, proof.request_fingerprint, command)).toThrow();
    for (const row of [{ ...proof, created_at: "bad" }, { ...proof, request_fingerprint: "a" }, { ...proof, kind: "other" }]) expect(() => decodeOperationProof(row)).toThrow();
  });
  it("rejects stale or same-version conflicting authority after proof", () => {
    expect(() => assertOperationAuthority(original, receipt, proof, receipt)).not.toThrow();
    for (const row of [original, { ...receipt, updated_at: created }, { ...receipt, status: "rejected" as const }, { ...receipt, approved_amount: 10 }]) expect(() => assertOperationAuthority(original, receipt, proof, row)).toThrow();
    expect(() => assertOperationAuthority(original, receipt, proof, { ...receipt, status: "approved_pending_refund", approved_amount: 10, version: 3 })).not.toThrow();
    expect(() => assertOperationAuthority(original, null, proof, receipt)).not.toThrow();
  });
  it("matches the server canonical SHA256 for merchant logistics and platform approval", async () => {
    for (const [role, row, data] of [["merchant", original, input], ["merchant", { ...original, status: "replacement_pending" }, { ...input, action: "ship_replacement", carrier: "测试快递", trackingNo: "TEST-12345" }], ["platform", receipt, { ...input, action: "approve", approvedAmount: "12.35" }]] as const) {
      const normalized = normalizeOperationCommand(role, row, data), server = normalizeAfterSaleAction({ ...normalized, idempotency_key: key }, key);
      expect(await operationFingerprint(role, id, normalized, key)).toBe(afterSaleFingerprint({ id, requested: role, ...server }));
    }
  });
});

describe("management after-sales scoped client", () => {
  it("uses scoped credentials and uncached typed list, detail, write and proof endpoints", async () => {
    const s = transport(); s.respond.mockResolvedValueOnce(response({ items: [original], next_cursor: "next-cursor" })); await s.api.list(); await s.api.read(id); await s.api.write(original, command, key); s.respond.mockResolvedValueOnce(response(proof)); await s.api.proof(id, key);
    expect(s.calls.map(call => call.path)).toEqual(["/api/merchant/after-sales", `/api/merchant/after-sales/${id}`, `/api/merchant/after-sales/${id}/actions`, `/api/merchant/after-sales/${id}/action-receipts/${key}`]);
    for (const call of s.calls) { expect(call.init?.cache).toBe("no-store"); expect(new Headers(call.init?.headers).get("Authorization")).toBe("Bearer synthetic-operations-token"); }
    expect(JSON.parse(String(s.calls[2]?.init?.body))).toEqual({ ...command, idempotency_key: key }); expect(new Headers(s.calls[2]?.init?.headers).get("Idempotency-Key")).toBe(key);
  });
  it("requires a complete ordinary transition receipt even when headers are entirely absent", async () => {
    const s = transport(), cases: Record<string, string>[] = [{}, { "X-Idempotency-Key": key }, { "X-Idempotency-Key": foreign, "X-Idempotency-Replayed": "true" }];
    for (const headers of cases) { s.respond.mockResolvedValueOnce(response(receipt, headers)); await expect(s.api.write(original, command, key)).rejects.toThrow("幂等回执"); }
  });
  it("accepts the existing refund-command response without claiming proof or refund completion", async () => {
    const s = transport("platform"), row = { ...receipt, status: "approved_pending_refund" as const }, data = normalizeOperationCommand("platform", row, { ...input, action: "prepare_refund" });
    s.respond.mockResolvedValueOnce(response({ ...row, status: "refund_processing", version: 3 })); await expect(s.api.write(row, data, key)).resolves.toMatchObject({ status: "refund_processing" }); expect(s.calls).toHaveLength(1);
    s.respond.mockResolvedValueOnce(response({ ...row, version: 3 }, { "X-Idempotency-Key": foreign })); await expect(s.api.write(row, data, key)).rejects.toThrow("幂等回执");
  });
  it("rejects cross-request reads and proofs", async () => {
    const s = transport(); s.respond.mockResolvedValueOnce(response({ ...original, id: foreign })); await expect(s.api.read(id)).rejects.toThrow(); s.respond.mockResolvedValueOnce(response({ ...proof, idempotency_key: foreign })); await expect(s.api.proof(id, key)).rejects.toThrow("不属于原操作");
  });
  it("validates request inputs before transport", async () => {
    const s = transport(); await expect(s.api.list("?invalid")).rejects.toThrow(); await expect(s.api.read("wrong")).rejects.toThrow(); await expect(s.api.write(original, { ...command, approvedAmount: 5 }, key)).rejects.toThrow(); await expect(s.api.write(original, { ...command, evidence: { forged: "evidence" } as never }, key)).rejects.toThrow(); expect(s.calls).toHaveLength(0);
  });
  it("does not replay unauthorized requests or use a revoked account", async () => {
    const s = transport(), recover = vi.fn(async () => "other-account-token"); setApiSessionRecoveryProvider(recover); s.respond.mockResolvedValueOnce(new Response("{}", { status: 401 })); await expect(s.api.write(original, command, key)).rejects.toBeInstanceOf(ApiRequestError); expect(recover).not.toHaveBeenCalled(); s.leave(); await expect(s.api.read(id)).rejects.toThrow("会话已结束"); expect(s.calls).toHaveLength(1);
  });
  it("rejects a late response from the old account", async () => {
    const s = transport(); let resolve!: (value: Response) => void; s.respond.mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; })); const pending = s.api.read(id); s.leave(); resolve(response(original)); await expect(pending).rejects.toThrow("会话已结束");
  });
  it("bounds a hanging write and never silently replays it", async () => {
    vi.useFakeTimers(); try { const s = transport(); s.respond.mockImplementation(() => new Promise<Response>(() => {})); const pending = expect(s.api.write(original, command, key)).rejects.toThrow("超时"); await vi.advanceTimersByTimeAsync(10000); await pending; expect(s.calls).toHaveLength(1); expect(s.calls[0]?.init?.signal?.aborted).toBe(true); } finally { vi.useRealTimers(); }
  });
});
