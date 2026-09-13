// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { AlipayOrderRepository } from "../../server/context/alipay-order.ts";
import { createAlipayOrderService } from "../../server/orchestration/alipay-order-service.ts";
import { alipayInput, alipayNow, alipayOptions } from "../fixtures/alipay-app.ts";

function setup() {
  const prepare = vi.fn<AlipayOrderRepository["prepare"]>().mockImplementation(async (_scope, issue) => ({ status: "ready", command: await issue(alipayNow), replayed: false }));
  const recover = vi.fn<AlipayOrderRepository["recover"]>().mockResolvedValue({ status: "reconciliation_required", command: null, replayed: false });
  const repository = { prepare, recover }, options = { ...alipayOptions(), now: () => 0 }, input = { ...alipayInput() };
  const service = createAlipayOrderService(repository, options), user = "98700000-0000-4000-8000-000000000001", fingerprint = "a".repeat(64);
  return { repository, options, input, service, user, fingerprint, run: () => service.prepare(user, fingerprint, input, "Synthetic order") };
}
describe("private durable Alipay order service", () => {
  it("signs against the database clock instead of the caller clock", async () => {
    const s = setup(), result = await s.run();
    expect(result.command?.signedAt).toBe(new Date(alipayNow).toISOString());
    expect(s.repository.prepare.mock.calls[0]![0]).toMatchObject({ userId: s.user, fingerprint: s.fingerprint, request: s.input });
  });
  it("recovers without invoking issuance even for an expired original request", async () => {
    const s = setup(); s.input.expiresAt = "2020-01-01T00:00:00.000Z";
    expect(await s.service.recover(s.user, s.fingerprint, s.input, "Synthetic order")).toEqual({ status: "reconciliation_required", command: null, replayed: false });
    expect(s.repository.prepare).not.toHaveBeenCalled();
  });
  it("captures request and merchant options before storage can yield", async () => {
    const s = setup(), original = { ...s.input };
    s.repository.prepare.mockImplementation(async (_scope, issue) => {
      s.input.amountMinor = 1; s.options.notifyUrl = "https://changed.example.test/notify";
      return { status: "ready", command: await issue(alipayNow), replayed: false };
    });
    const result = await s.run(); expect(result.command?.request).toEqual(original);
    expect(new URLSearchParams(result.command!.orderString).get("notify_url")).toBe(alipayOptions().notifyUrl);
  });
  it("rejects invalid configuration before repository access", () => {
    const s = setup(); expect(() => createAlipayOrderService(s.repository, { ...s.options, appPrivateKeyPem: "invalid" })).toThrow();
    expect(s.repository.prepare).not.toHaveBeenCalled(); expect(s.repository.recover).not.toHaveBeenCalled();
  });
  it("rejects invalid original request before repository access", () => {
    const s = setup(); s.input.amountMinor = 1.5; expect(s.run).toThrow(); expect(s.repository.prepare).not.toHaveBeenCalled();
  });
  it("does not turn a storage failure into usable cashier parameters", async () => {
    const s = setup(); s.repository.prepare.mockRejectedValue(new Error("transaction unavailable"));
    await expect(s.run()).rejects.toThrow("transaction unavailable");
  });
  it("passes through settled-state withholding without signing again", async () => {
    const s = setup(); s.repository.prepare.mockResolvedValue({ status: "reconciliation_required", command: null, replayed: true });
    expect(await s.run()).toEqual({ status: "reconciliation_required", command: null, replayed: true });
  });
  it("binds context to the signing key and subject but not the caller clock", async () => {
    const s = setup(); await s.run(); const first = s.repository.prepare.mock.calls[0]![0].contextHash;
    await createAlipayOrderService(s.repository, { ...s.options, now: () => 1 }).prepare(s.user, s.fingerprint, s.input, "Synthetic order");
    expect(s.repository.prepare.mock.calls[1]![0].contextHash).toBe(first);
    await s.service.prepare(s.user, s.fingerprint, s.input, "Changed subject");
    expect(s.repository.prepare.mock.calls[2]![0].contextHash).not.toBe(first);
  });
});
