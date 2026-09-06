// @vitest-environment node
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { WechatpayPrepayRecovery, WechatpayPrepayRepository } from "../../server/context/wechatpay-prepay.ts";
import { createWechatpayPrepayService } from "../../server/orchestration/wechatpay-prepay-service.ts";
import { createWechatpayQueryFixture } from "../fixtures/wechatpay-query.ts";

function setup() {
  const fixture = createWechatpayQueryFixture(), userId = randomUUID(), fingerprint = "a".repeat(64);
  const request = { localPaymentId: randomUUID(), orderId: randomUUID(), orderNo: "SYNTHETIC-1", provider: "wechatpay",
    amountMinor: 10000, currency: "CNY", expiresAt: new Date(fixture.now + 300000).toISOString(), idempotencyKey: randomUUID() };
  const recovery: WechatpayPrepayRecovery = { journal: { version: 1, token: randomUUID(), contextHash: "b".repeat(64),
    commandHash: "c".repeat(64), startedAt: new Date(fixture.now).toISOString(), receipt: null }, receiptUsable: false };
  const recover = vi.fn<WechatpayPrepayRepository["recover"]>().mockResolvedValue(null);
  const begin = vi.fn<WechatpayPrepayRepository["begin"]>().mockResolvedValue({ claimed: true, recovery });
  const save = vi.fn<WechatpayPrepayRepository["save"]>().mockImplementation(async (_scope, _token, receipt) => ({ journal: { ...recovery.journal, receipt }, receiptUsable: true }));
  const repository = { recover, begin, save };
  const transport = vi.fn(async () => fixture.response({ prepay_id: "synthetic-prepay" }));
  const options = { ...fixture.options, notifyUrl: "https://merchant.example.test/notify", transport };
  const service = createWechatpayPrepayService(repository, options);
  const create = () => service.create(userId, fingerprint, request, "Synthetic order");
  return { fixture, userId, fingerprint, request, recovery, repository, transport, options, service, create };
}

describe("candidate durable WeChat prepay orchestration", () => {
  it("commits a claim before transport and saves only the authenticated receipt with its claim token", async () => {
    const s = setup();
    s.transport.mockImplementation(async () => { expect(s.repository.begin).toHaveBeenCalledOnce(); return s.fixture.response({ prepay_id: "synthetic-prepay" }); });
    expect(await s.create()).toMatchObject({ status: "receipt_saved", receipt: { prepayId: "synthetic-prepay" } });
    expect(s.repository.save.mock.calls[0]![1]).toBe(s.recovery.journal.token);
    expect(s.repository.save.mock.calls[0]![2].request).toEqual(s.request);
    expect(s.transport).toHaveBeenCalledOnce();
  });
  it("recovers an existing uncertain dispatch even when its original deadline is no longer signable", async () => {
    const s = setup(); s.request.expiresAt = new Date(s.fixture.now - 1000).toISOString();
    s.repository.recover.mockResolvedValue(s.recovery);
    expect(await s.create()).toEqual({ status: "reconciliation_required", receipt: null });
    expect(s.repository.begin).not.toHaveBeenCalled(); expect(s.transport).not.toHaveBeenCalled();
  });
  it("does not dispatch when another instance wins the claim race", async () => {
    const s = setup(); s.repository.begin.mockResolvedValue({ claimed: false, recovery: s.recovery });
    expect(await s.create()).toEqual({ status: "reconciliation_required", receipt: null });
    expect(s.transport).not.toHaveBeenCalled(); expect(s.repository.save).not.toHaveBeenCalled();
  });
  it("does not send when the durable claim cannot commit", async () => {
    const s = setup(); s.repository.begin.mockRejectedValue(new Error("commit unavailable"));
    await expect(s.create()).rejects.toThrow("commit unavailable"); expect(s.transport).not.toHaveBeenCalled();
  });
  it("does not guess a new dispatch when the journal cannot be read", async () => {
    const s = setup(); s.repository.recover.mockRejectedValue(new Error("read unavailable"));
    await expect(s.create()).rejects.toThrow("read unavailable"); expect(s.repository.begin).not.toHaveBeenCalled(); expect(s.transport).not.toHaveBeenCalled();
  });
  it("validates a fresh request before committing an irreversible dispatch claim", async () => {
    const s = setup(); s.request.currency = "USD";
    await expect(s.create()).rejects.toMatchObject({ code: "WECHATPAY_APP_ORDER_INPUT_INVALID" });
    expect(s.repository.begin).not.toHaveBeenCalled(); expect(s.transport).not.toHaveBeenCalled();
  });
  it("contains post-dispatch persistence errors without returning a usable receipt or resending", async () => {
    const s = setup(); s.repository.save.mockRejectedValue(new Error("private connection detail"));
    await expect(s.create()).rejects.toMatchObject({ code: "WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN", retryable: true });
    expect(s.transport).toHaveBeenCalledOnce();
  });
  it("does not persist an unauthenticated prepay response", async () => {
    const s = setup(); s.transport.mockImplementation(async () => ({ ...s.fixture.response({ prepay_id: "authentic" }), rawBody: Buffer.from('{"prepay_id":"tampered"}') }));
    await expect(s.create()).rejects.toMatchObject({ code: "WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN" });
    expect(s.repository.save).not.toHaveBeenCalled(); expect(s.transport).toHaveBeenCalledOnce();
  });
  it("snapshots input and merchant context before awaiting storage", async () => {
    const s = setup(), original = { ...s.request };
    s.repository.recover.mockImplementation(async () => { s.request.amountMinor = 1; s.options.appId = "changed"; return null; });
    await s.create();
    expect(s.repository.begin.mock.calls[0]![0].request).toEqual(original);
    expect(JSON.parse(s.repository.begin.mock.calls[0]![1].body).appid).toBe(s.fixture.options.appId);
  });
  it("withholds a saved receipt when persistence reports that payment has already settled", async () => {
    const s = setup(); s.repository.save.mockImplementation(async (_scope, _token, receipt) => ({ journal: { ...s.recovery.journal, receipt }, receiptUsable: false }));
    expect(await s.create()).toEqual({ status: "reconciliation_required", receipt: null });
    expect(s.transport).toHaveBeenCalledOnce();
  });
});
