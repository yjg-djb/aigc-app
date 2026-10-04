// @vitest-environment node
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { afterSaleFingerprint, type AfterSaleActionInput } from "../../server/context/after-sales.ts";
import type { DatabaseQueryResult } from "../../server/core/database.ts";
import { readAfterSaleActionReceipt, readAlipayAfterSaleActionReceipt } from "../../server/storage/postgres/after-sale-action-receipt.ts";

const actor = randomUUID(), id = randomUUID(), key = randomUUID(), refundId = randomUUID();
const input: AfterSaleActionInput = { action: "prepare_refund", note: "Retain the operator's exact reason", evidence: { source: "reviewed" }, logistics: {}, approvedAmount: null, idempotencyKey: key };
function fixture() {
  const content = { version: 1, refundId, paymentFactId: randomUUID(), request: { localRefundId: refundId, localPaymentId: randomUUID(), orderId: randomUUID() },
    policy: { appId: "synthetic-app", sellerId: "synthetic-merchant", reason: "Server policy" } };
  const preparedFingerprint = afterSaleFingerprint(content);
  return { refund_id: refundId, request_fingerprint: afterSaleFingerprint({ id, requested: "platform", ...input }), created_at: new Date("2026-10-05T00:00:00.000Z"),
    input: structuredClone(input), prepared: { ...content, fingerprint: preparedFingerprint }, prepared_fingerprint: preparedFingerprint };
}
function database(rows: readonly object[]) {
  const observed = vi.fn<(statement: string, parameters?: readonly unknown[]) => Promise<DatabaseQueryResult<object>>>().mockResolvedValue({ rows, rowCount: rows.length });
  return { observed, async query<Row extends object>(statement: string, parameters?: readonly unknown[]): Promise<DatabaseQueryResult<Row>> {
    const result = await observed(statement, parameters);
    // This fixture supplies the selected SQL projection; keep the executor's generic method intact.
    return { rows: result.rows as readonly Row[], rowCount: result.rowCount };
  } };
}

describe("Alipay action proof keeps the management command and original journal bound", () => {
  it("returns only the original refund and generic command fingerprint", async () => {
    const row = fixture(), tx = database([row]);
    await expect(readAlipayAfterSaleActionReceipt(tx, actor, id, key)).resolves.toEqual({ refundId, policyFingerprint: afterSaleFingerprint(row.prepared.policy), receipt: {
      idempotency_key: key, request_id: id, request_fingerprint: row.request_fingerprint, kind: "refund_command", created_at: row.created_at.toISOString(),
    } });
    expect(tx.observed).toHaveBeenCalledWith(expect.stringContaining("a.request_fingerprint=r.request_fingerprint"), [actor, id, key]);
    expect(tx.observed.mock.calls[0]![0]).toContain("a.received_at");
  });
  it.each(["note", "evidence", "logistics", "action", "approvedAmount", "idempotencyKey"] as const)("rejects a changed %s without accepting the stored digest", async field => {
    const row = fixture(), changed: Record<string, unknown> = { ...row.input, [field]: field === "evidence" || field === "logistics" ? { changed: true } : field === "approvedAmount" ? 1 : "changed" };
    await expect(readAlipayAfterSaleActionReceipt(database([{ ...row, input: changed }]), actor, id, key)).resolves.toBeNull();
  });
  it("rejects a different request identity even with an otherwise valid record", async () => {
    await expect(readAlipayAfterSaleActionReceipt(database([fixture()]), actor, randomUUID(), key)).resolves.toBeNull();
  });
  it.each(["reason", "appId", "sellerId"] as const)("rejects changed prepared policy %s", async field => {
    const row = fixture(); row.prepared.policy[field] = "changed";
    await expect(readAlipayAfterSaleActionReceipt(database([row]), actor, id, key)).resolves.toBeNull();
  });
  it("rejects a different prepared fingerprint", async () => {
    const row = fixture(); row.prepared_fingerprint = "a".repeat(64);
    await expect(readAlipayAfterSaleActionReceipt(database([row]), actor, id, key)).resolves.toBeNull();
  });
  it.each([null, [], "malformed"])("rejects malformed command evidence: %j", async value => {
    await expect(readAlipayAfterSaleActionReceipt(database([{ ...fixture(), input: value }]), actor, id, key)).resolves.toBeNull();
  });
  it.each([0, 2])("rejects %i matching records", async count => {
    await expect(readAlipayAfterSaleActionReceipt(database(Array.from({ length: count }, fixture)), actor, id, key)).resolves.toBeNull();
  });
  it("only extends the platform receipt path after its original command proof is absent", async () => {
    const tx = database([fixture()]); tx.observed.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await expect(readAfterSaleActionReceipt(tx, actor, "platform", id, key)).resolves.toMatchObject({ kind: "refund_command", request_id: id });
    expect(tx.observed).toHaveBeenCalledTimes(2);
    const merchant = database([]);
    await expect(readAfterSaleActionReceipt(merchant, actor, "merchant", id, key)).resolves.toBeNull();
    expect(merchant.observed).toHaveBeenCalledTimes(1);
  });
  it("does not replace an ambiguous original proof or hide a database error", async () => {
    const tx = database([{}, {}]);
    await expect(readAfterSaleActionReceipt(tx, actor, "platform", id, key)).resolves.toBeNull();
    expect(tx.observed).toHaveBeenCalledTimes(1);
    tx.observed.mockRejectedValueOnce(Error("database unavailable"));
    await expect(readAlipayAfterSaleActionReceipt(tx, actor, id, key)).rejects.toThrow("database unavailable");
  });
});
