import { afterEach, describe, expect, it, vi } from "vitest";
import { createAllocationApi, allocationErrorMessage, type AllocationApi } from "../../src/app/features/admin/refund-allocation/api";
import { createAllocationController } from "../../src/app/features/admin/refund-allocation/controller";
import { allocationAmount, assertCommandResult, decodeAllocationProposal, decodeAllocationSnapshot, decodeFinanceAccess, parseAllocationAmount, type AllocationCommand, type AllocationSnapshot } from "../../src/app/features/admin/refund-allocation/contract";
import { ApiRequestError, setApiSessionRecoveryProvider } from "../../src/app/services/httpClient";
import { access, actorId, allocationId, approved, deferred, evidenceRef, key, lines, proposal, proposalId, reason, refundId, reviewerId, reviewNote, snapshot } from "../fixtures/refund-allocation";

function fixture(id = actorId) {
  let active = true;
  const api = { actorId: id, access: vi.fn<AllocationApi["access"]>(async () => ({ userId: id, canManage: true })), refund: vi.fn<AllocationApi["refund"]>(async () => snapshot), proposal: vi.fn<AllocationApi["proposal"]>(async () => proposal), write: vi.fn<AllocationApi["write"]>(async () => proposal) } satisfies AllocationApi;
  const createKey = vi.fn(() => key), controller = createAllocationController(api, () => active, createKey);
  return { api, controller, createKey, leave: () => { active = false; } };
}
const command: AllocationCommand = { kind: "propose", snapshot, items: lines, reason, evidenceRef, key };
afterEach(() => { vi.unstubAllGlobals(); setApiSessionRecoveryProvider(null); });

describe("allocation amount and response contract", () => {
  it.each([["0", 0], ["0.01", 1], ["20.1", 2010], ["20.10", 2010], ["90071992547409.91", Number.MAX_SAFE_INTEGER]] as const)("parses %s exactly", (input, expected) => expect(parseAllocationAmount(input)).toBe(expected));
  it.each(["", " ", " 2.00", "1e2", "-1", "+1", "01", "1,000", "0.001", ".01", "1.", "90071992547409.92"])("rejects ambiguous or unsafe input %s", input => expect(parseAllocationAmount(input)).toBeNull());
  it("formats small and large amounts without implicit currency scaling", () => { expect(allocationAmount(1, "CNY")).toBe("CNY 0.01"); expect(allocationAmount(Number.MAX_SAFE_INTEGER, "CNY")).toBe("CNY 90071992547409.91"); });
  it("decodes complete source/proposal and current finance identity", () => {
    expect(decodeAllocationProposal(proposal)).toEqual(proposal); expect(decodeAllocationSnapshot({ ...snapshot, proposals: [approved] }, refundId).proposals).toEqual([approved]);
    expect(decodeFinanceAccess(access, actorId).canManage).toBe(true); expect(decodeFinanceAccess({ ...access, permissions: ["platform.finance.read"] }, actorId).canManage).toBe(false);
    expect(() => decodeFinanceAccess({ ...access, userId: reviewerId }, actorId)).toThrow(); expect(() => decodeFinanceAccess({ ...access, permissions: ["platform.orders.manage"] }, actorId)).toThrow();
  });
  it("rejects missing/duplicate/overallocated items, contradictory reviews and foreign refunds", () => {
    for (const row of [{ ...proposal, items: [lines[0]] }, { ...proposal, items: [lines[0], lines[0]] }, { ...proposal, items: [{ ...lines[0], amountMinor: 3001 }, { ...lines[1], amountMinor: 0 }] }, { ...proposal, reviewedBy: reviewerId }, { ...approved, reviewedBy: actorId }, { ...proposal, source: { ...snapshot.source, paymentAmountMinor: 100 } }]) expect(() => decodeAllocationProposal(row)).toThrow();
    expect(() => decodeAllocationSnapshot(snapshot, allocationId(90))).toThrow(); expect(() => decodeAllocationSnapshot({ ...snapshot, proposals: [proposal, { ...proposal, id: allocationId(30) }] }, refundId)).toThrow();
  });
  it("allows reading historic proposals with a different current fingerprint", () => expect(decodeAllocationSnapshot({ ...snapshot, sourceFingerprint: "c".repeat(64), proposals: [proposal] }, refundId).proposals).toHaveLength(1));
  it("checks command, actor, source, complete amounts and review attribution", () => {
    expect(() => assertCommandResult(command, proposal, actorId)).not.toThrow();
    for (const row of [{ ...proposal, requestedBy: reviewerId }, { ...proposal, evidenceRef: "wrong-reference" }, { ...proposal, source: { ...snapshot.source, amountMinor: 1999 } }]) expect(() => assertCommandResult(command, row, actorId)).toThrow();
    const review = { kind: "review", proposal, decision: "approve", note: reviewNote, key } as const;
    expect(() => assertCommandResult(review, approved, reviewerId)).not.toThrow(); expect(() => assertCommandResult(review, approved, actorId)).toThrow();
  });
});

describe("page-local allocation controller", () => {
  it("is inert until a read, then writes once and confirms through exact GET", async () => {
    const s = fixture(); expect(s.api.access).not.toHaveBeenCalled(); await s.controller.load({ kind: "refund", id: refundId });
    await s.controller.propose(lines, reason, evidenceRef); expect(s.api.write).toHaveBeenCalledExactlyOnceWith(command); expect(s.api.proposal).toHaveBeenCalledWith(proposalId);
    expect(s.controller.getSnapshot()).toMatchObject({ intent: null, busy: false, snapshot: { proposals: [proposal] } }); expect(s.controller.getSnapshot().notice).toContain("回读");
  });
  it("blocks double clicks synchronously and keeps one key after lost POST", async () => {
    const s = fixture(), pending = deferred<typeof proposal>(); await s.controller.load({ kind: "refund", id: refundId }); s.api.write.mockImplementationOnce(() => pending.promise);
    const first = s.controller.propose(lines, reason, evidenceRef); await s.controller.propose(lines, reason, evidenceRef); await Promise.resolve(); pending.reject(new TypeError("Synthetic lost receipt")); await first;
    expect(s.createKey).toHaveBeenCalledTimes(1); expect(s.controller.getSnapshot().intent?.command).toEqual(command); expect(s.controller.getSnapshot().notice).toBe("");
    await s.controller.propose(lines, "changed-material-reason", evidenceRef); await s.controller.load({ kind: "refund", id: allocationId(99) }); expect(s.api.write).toHaveBeenCalledTimes(1);
    await s.controller.retry(); expect(s.api.write.mock.calls.map(([c]) => c)).toEqual([command, command]); expect(s.controller.getSnapshot().intent).toBeNull();
  });
  it("only GETs after a valid receipt whose authority read failed", async () => {
    const s = fixture(); await s.controller.load({ kind: "refund", id: refundId }); s.api.proposal.mockRejectedValueOnce(new ApiRequestError("Synthetic missing read", 404, "NOT_FOUND", null));
    await s.controller.propose(lines, reason, evidenceRef); expect(s.controller.getSnapshot().intent?.receipt?.id).toBe(proposalId); expect(s.controller.getSnapshot().notice).toBe("");
    s.api.access.mockResolvedValue({ userId: actorId, canManage: false }); await s.controller.retry(); expect(s.api.write).toHaveBeenCalledTimes(1); expect(s.api.proposal).toHaveBeenCalledTimes(2); expect(s.controller.getSnapshot().intent).toBeNull();
  });
  it("retains an uncertain first write even when the explicit retry is forbidden", async () => {
    const s = fixture(); await s.controller.load({ kind: "refund", id: refundId }); s.api.write.mockRejectedValueOnce(new TypeError("lost")).mockRejectedValueOnce(new ApiRequestError("revoked", 403, "FORBIDDEN", null));
    await s.controller.propose(lines, reason, evidenceRef); await s.controller.retry(); expect(s.controller.getSnapshot().intent?.command.key).toBe(key);
  });
  it("releases a definitively rejected first POST without claiming success", async () => {
    const s = fixture(); await s.controller.load({ kind: "refund", id: refundId }); s.api.write.mockRejectedValueOnce(new ApiRequestError("请重新读取退款范围", 409, "REFUND_ALLOCATION_SOURCE_CHANGED", null));
    await s.controller.propose(lines, reason, evidenceRef); expect(s.controller.getSnapshot()).toMatchObject({ intent: null, notice: "", busy: false });
  });
  it("rechecks current manage permission before a write", async () => {
    const s = fixture(); await s.controller.load({ kind: "refund", id: refundId }); s.api.access.mockResolvedValue({ userId: actorId, canManage: false }); await s.controller.propose(lines, reason, evidenceRef);
    expect(s.api.write).not.toHaveBeenCalled(); expect(s.controller.getSnapshot().access?.canManage).toBe(false);
  });
  it("blocks self-review for approve and reject, allowing an independent reviewer", async () => {
    const self = fixture(); await self.controller.load({ kind: "proposal", id: proposalId });
    await self.controller.review(proposalId, "approve", reviewNote); await self.controller.review(proposalId, "reject", reviewNote); expect(self.api.write).not.toHaveBeenCalled();
    const other = fixture(reviewerId); await other.controller.load({ kind: "proposal", id: proposalId }); other.api.write.mockResolvedValue(approved); other.api.proposal.mockResolvedValue(approved);
    await other.controller.review(proposalId, "approve", reviewNote); expect(other.controller.getSnapshot().proposal).toEqual(approved); expect(other.controller.getSnapshot().notice).toContain("通过");
  });
  it("requires complete exact amounts and meaningful evidence", async () => {
    const s = fixture(); await s.controller.load({ kind: "refund", id: refundId });
    await s.controller.propose([lines[0]!], reason, evidenceRef); await s.controller.propose([{ ...lines[0]!, amountMinor: 3001 }, lines[1]!], reason, evidenceRef); await s.controller.propose(lines, "short", evidenceRef);
    expect(s.api.write).not.toHaveBeenCalled(); expect(s.createKey).not.toHaveBeenCalled();
  });
  it("does not create another proposal while one is pending or after 20 attempts", async () => {
    const s = fixture(); s.api.refund.mockResolvedValue({ ...snapshot, proposals: [proposal] }); await s.controller.load({ kind: "refund", id: refundId }); await s.controller.propose(lines, reason, evidenceRef); expect(s.api.write).not.toHaveBeenCalled();
    s.api.refund.mockResolvedValue({ ...snapshot, proposals: Array.from({ length: 20 }, (_, n) => ({ ...approved, id: allocationId(n + 30), status: "rejected" as const })) }); await s.controller.refresh(); await s.controller.propose(lines, reason, evidenceRef); expect(s.api.write).not.toHaveBeenCalled();
  });
  it("suppresses late query responses and subsequent old-scope writes", async () => {
    const s = fixture(), late = deferred<AllocationSnapshot>(); s.api.refund.mockImplementationOnce(() => late.promise); const read = s.controller.load({ kind: "refund", id: refundId }); await Promise.resolve();
    await s.controller.load({ kind: "proposal", id: proposalId }); late.resolve(snapshot); await read; expect(s.controller.getSnapshot().snapshot).toBeNull(); expect(s.controller.getSnapshot().proposal?.id).toBe(proposalId);
    s.leave(); await s.controller.review(proposalId, "approve", reviewNote); expect(s.api.write).not.toHaveBeenCalled();
  });
  it("does not POST when the scope ends during permission verification", async () => {
    const s = fixture(); await s.controller.load({ kind: "refund", id: refundId }); const pending = deferred<{ userId: string; canManage: boolean }>(); s.api.access.mockImplementationOnce(() => pending.promise);
    const write = s.controller.propose(lines, reason, evidenceRef); s.leave(); pending.resolve({ userId: actorId, canManage: true }); await write; expect(s.api.write).not.toHaveBeenCalled();
  });
  it("does not read or announce a POST returned after leaving", async () => {
    const s = fixture(); await s.controller.load({ kind: "refund", id: refundId }); const pending = deferred<typeof proposal>(); s.api.write.mockImplementationOnce(() => pending.promise);
    const write = s.controller.propose(lines, reason, evidenceRef); await Promise.resolve(); s.leave(); pending.resolve(proposal); await write; expect(s.api.proposal).not.toHaveBeenCalled(); expect(s.controller.getSnapshot().notice).toBe("");
  });
  it("treats mismatched authority reads as uncertain and only retries reads", async () => {
    const s = fixture(); await s.controller.load({ kind: "refund", id: refundId }); s.api.proposal.mockResolvedValueOnce({ ...proposal, id: allocationId(90) }); await s.controller.propose(lines, reason, evidenceRef);
    expect(s.controller.getSnapshot().notice).toBe(""); expect(s.controller.getSnapshot().intent?.receipt).toEqual(proposal); await s.controller.retry(); expect(s.api.write).toHaveBeenCalledTimes(1);
  });
  it("invalid IDs make no request and schema-unavailable errors do not look like empty data", async () => {
    const s = fixture(); await s.controller.load({ kind: "refund", id: "bad" }); expect(s.api.access).not.toHaveBeenCalled(); s.api.refund.mockRejectedValue(new ApiRequestError("schema", 503, "REFUND_ALLOCATION_SCHEMA_REQUIRED", null));
    await s.controller.load({ kind: "refund", id: refundId }); expect(s.controller.getSnapshot().snapshot).toBeNull(); expect(s.controller.getSnapshot().error).toContain("尚未启用");
  });
});

describe("allocation typed HTTP transport", () => {
  function transport() {
    let active = true;
    const calls: { path: string; init?: RequestInit }[] = [];
    const respond = vi.fn(async (path: string, init?: RequestInit) => new Response(JSON.stringify(path.endsWith("/access") ? access : init?.method === "POST" || path.includes("/proposals/") ? proposal : snapshot), { status: init?.method === "POST" ? 201 : 200, headers: { "X-Idempotency-Key": key, "X-Idempotency-Replayed": "false" } }));
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => { const path = new URL(input, "https://example.test").pathname; calls.push({ path, init }); return respond(path, init); });
    return { api: createAllocationApi({ accessToken: "synthetic-allocation-token", isCurrent: () => active }, actorId), respond, calls, leave: () => { active = false; } };
  }
  it("uses scoped credentials, no-store, integer cents and matching header/body keys", async () => {
    const s = transport(); await s.api.access(); await s.api.refund(refundId); await s.api.write(command); await s.api.proposal(proposalId);
    expect(s.calls.every(c => new Headers(c.init?.headers).get("Authorization") === "Bearer synthetic-allocation-token" && c.init?.cache === "no-store")).toBe(true);
    const post = s.calls[2]!; expect(new Headers(post.init?.headers).get("Idempotency-Key")).toBe(key); expect(JSON.parse(String(post.init?.body))).toEqual({ sourceFingerprint: snapshot.sourceFingerprint, items: lines, reason, evidenceRef, idempotency_key: key });
  });
  it("rejects a missing/wrong receipt without declaring success", async () => {
    const s = transport(); s.respond.mockResolvedValue(new Response(JSON.stringify(proposal), { status: 201 })); await expect(s.api.write(command)).rejects.toThrow("幂等回执");
  });
  it("does not auto-replay 401 and fences a late response or old callback", async () => {
    const s = transport(), recover = vi.fn(async () => "different-token"); setApiSessionRecoveryProvider(recover); s.respond.mockResolvedValueOnce(new Response("{}", { status: 401 }));
    await expect(s.api.write(command)).rejects.toBeInstanceOf(ApiRequestError); expect(s.calls).toHaveLength(1); expect(recover).not.toHaveBeenCalled();
    const pending = deferred<Response>(); s.respond.mockImplementationOnce(() => pending.promise); const read = s.api.refund(refundId); s.leave(); pending.resolve(new Response(JSON.stringify(snapshot))); await expect(read).rejects.toThrow("会话已结束");
    await expect(s.api.write(command)).rejects.toThrow("会话已结束"); expect(s.calls).toHaveLength(2);
  });
  it("bounds a hanging POST and leaves only explicit same-key recovery", async () => {
    vi.useFakeTimers();
    try { const s = transport(); s.respond.mockImplementation(() => new Promise<Response>(() => {})); const pending = s.api.write(command); const failure = expect(pending).rejects.toThrow("超时"); await vi.advanceTimersByTimeAsync(10000); await failure; expect(s.calls).toHaveLength(1); expect(s.calls[0]?.init?.signal?.aborted).toBe(true); }
    finally { vi.useRealTimers(); }
  });
  it("maps missing service and expired finance permission distinctly", () => { expect(allocationErrorMessage(new ApiRequestError("missing", 503, "REFUND_ALLOCATION_SCHEMA_REQUIRED", null))).toContain("尚未启用"); expect(allocationErrorMessage(new ApiRequestError("denied", 403, "FORBIDDEN", null))).toContain("财务权限"); });
});
