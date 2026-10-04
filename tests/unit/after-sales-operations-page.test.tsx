import React from "react";
import { webcrypto } from "node:crypto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AfterSalesOperationsPage } from "../../src/app/features/after-sales/AfterSalesOperationsPage";
import { afterSaleFingerprint, normalizeAfterSaleAction } from "../../server/context/after-sales";
import type { AuthSession } from "../../src/app/services/identity";
import type { AfterSaleRequest } from "../../src/app/features/after-sales/types";
const identity = vi.hoisted(() => ({ get: vi.fn(), subscribe: vi.fn() }));
vi.mock("../../src/app/services/identity", () => ({ getCurrentSession: identity.get, onAuthStateChange: identity.subscribe }));
const id = "b1510000-0000-4000-8000-000000000001", actorId = "b1510000-0000-4000-8000-000000000002";
const original: AfterSaleRequest = { id, order_id: "b1510000-0000-4000-8000-000000000003", fulfillment_id: "b1510000-0000-4000-8000-000000000004", request_no: "AS-LOCAL-ONLY", request_type: "refund_only", status: "pending_merchant", reason: "本机合成售后原因", requested_amount: 20, approved_amount: null, version: 1, created_at: "2026-10-04T00:00:00.000Z", updated_at: "2026-10-04T00:00:00.000Z", response_due_at: null, store_name: "本机测试店铺", fulfillment_status: "paid" };
const session: AuthSession = { access_token: "synthetic-after-sales", assuranceLevel: "aal2", authenticationMethods: ["otp"], user: { id: actorId, app_metadata: { role: "merchant" }, user_metadata: {} } };
let authListener: (session: AuthSession | null) => void;
beforeEach(() => { vi.stubGlobal("crypto", webcrypto); identity.get.mockResolvedValue(session); identity.subscribe.mockImplementation((fn: typeof authListener) => { authListener = fn; return () => {}; }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });
function transport(role: "merchant" | "platform" = "merchant", initial = original) {
  let current = initial, lost = false, failProof = false, stale = false, writeDelay: Promise<void> | null = null;
  const writes: { key: string; body: Record<string, unknown> }[] = [];
  const respond = (body: unknown, headers?: Record<string, string>) => new Response(JSON.stringify(body), { headers });
  const send = vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url, "https://example.test").pathname;
    if (path.includes("refund-inventory/summary")) return respond({ reconciliationEffects: 0 });
    if (path.includes("refund-inventory/effects")) return respond({ items: [], next_cursor: null });
    if (path.endsWith("/after-sales")) return respond({ items: [current], next_cursor: null });
    if (path.endsWith("/actions")) {
      const key = new Headers(init?.headers).get("Idempotency-Key")!, body = JSON.parse(String(init?.body)) as Record<string, unknown>; writes.push({ key, body });
      if (writeDelay) await writeDelay;
      current = { ...initial, version: 2, updated_at: "2026-10-04T00:00:01.000Z", status: body.action === "approve" ? "approved_pending_refund" : body.action === "ship_replacement" ? "replacement_shipped" : body.action === "prepare_refund" ? "refund_processing" : "pending_platform", approved_amount: body.action === "approve" ? Number(body.approvedAmount) : initial.approved_amount };
      if (lost) { lost = false; throw new TypeError("lost write"); }
      return respond(current, { "X-Idempotency-Key": key, "X-Idempotency-Replayed": String(writes.length > 1) });
    }
    if (path.includes("/action-receipts/")) {
      if (failProof) throw new TypeError("proof offline");
      const write = writes.at(-1)!;
      return respond({ idempotency_key: write.key, request_id: id, request_fingerprint: afterSaleFingerprint({ id, requested: role, ...normalizeAfterSaleAction(write.body, write.key) }), kind: write.body.action === "prepare_refund" ? "refund_command" : "transition", created_at: "2026-10-04T00:00:01.000Z" });
    }
    return respond(stale && writes.length ? initial : current);
  });
  vi.stubGlobal("fetch", send);
  return { writes, send, lose: () => { lost = true; }, failProof: () => { failProof = true; }, stale: () => { stale = true; }, recover: () => { failProof = false; stale = false; }, delay: (promise: Promise<void>) => { writeDelay = promise; } };
}
async function review(label = "受理") { fireEvent.click(await screen.findByRole("button", { name: label })); await screen.findByRole("form", { name: "售后处理确认" }); }
function note() { fireEvent.change(screen.getByRole("textbox", { name: /处理说明/ }), { target: { value: "本机核对订单与申请说明" } }); }
function submit() { fireEvent.submit(screen.getByRole("form", { name: "售后处理确认" })); }
describe("after-sales operations actual page and scoped transport", () => {
  it("reads current detail before an explicit explained action and confirms exact proof plus detail", async () => {
    const s = transport(); render(<AfterSalesOperationsPage role="merchant" onBack={() => {}}/>); await review(); expect(s.writes).toHaveLength(0); expect(screen.getByRole("textbox", { name: /处理说明/ })).toHaveValue(""); note(); submit();
    await screen.findByText("已核对本次操作记录并回读当前售后状态。"); expect(s.writes).toHaveLength(1); expect(s.writes[0]?.body.note).toBe("本机核对订单与申请说明"); expect(screen.getByRole("region", { name: "当前售后详情" })).toHaveTextContent("待平台审核");
  });
  it("keeps a lost action locked and retries only its original content and key", async () => {
    const s = transport(); s.lose(); render(<AfterSalesOperationsPage role="merchant" onBack={() => {}}/>); await review(); note(); submit(); await screen.findByRole("button", { name: "使用原操作重试" });
    expect(screen.getByRole("button", { name: "返回商家订单" })).toBeDisabled(); expect(screen.getByRole("button", { name: "刷新售后队列" })).toBeDisabled(); expect(screen.getByRole("textbox", { name: /处理说明/ })).toBeDisabled(); expect(screen.getByRole("button", { name: "拒绝" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "使用原操作重试" })); await screen.findByText("已核对本次操作记录并回读当前售后状态。"); expect(s.writes).toHaveLength(2); expect(s.writes[0]).toEqual(s.writes[1]);
  });
  it.each(["proof", "stale"])("does not confirm %s failure and recovers with GET only", async mode => {
    const s = transport(); if (mode === "proof") s.failProof(); else s.stale(); render(<AfterSalesOperationsPage role="merchant" onBack={() => {}}/>); await review(); note(); submit(); await screen.findByRole("button", { name: "仅重读售后结果" }); expect(screen.queryByText("已核对本次操作记录并回读当前售后状态。")).toBeNull(); s.recover(); fireEvent.click(screen.getByRole("button", { name: "仅重读售后结果" })); await screen.findByText("已核对本次操作记录并回读当前售后状态。"); expect(s.writes).toHaveLength(1);
  });
  it("requires an explicit exact approval amount and does not silently approve the requested amount", async () => {
    identity.get.mockResolvedValue({ ...session, user: { ...session.user, app_metadata: { role: "admin" } } }); const s = transport("platform", { ...original, status: "pending_platform" }); render(<AfterSalesOperationsPage role="platform" onBack={() => {}}/>); await review("平台批准"); note(); submit(); await screen.findByText(/核准金额必须精确到分/); expect(s.writes).toHaveLength(0);
    fireEvent.change(screen.getByRole("textbox", { name: /核准金额/ }), { target: { value: "12.35" } }); submit(); await screen.findByText("已核对本次操作记录并回读当前售后状态。"); expect(s.writes[0]?.body.approvedAmount).toBe(12.35);
  });
  it("sends replacement logistics with the exact reviewed action", async () => {
    const s = transport("merchant", { ...original, request_type: "exchange", status: "replacement_pending" }); render(<AfterSalesOperationsPage role="merchant" onBack={() => {}}/>); await review("发出换货"); note(); fireEvent.change(screen.getByRole("textbox", { name: "物流公司" }), { target: { value: "测试物流" } }); fireEvent.change(screen.getByRole("textbox", { name: "运单号" }), { target: { value: "LOCAL-12345" } }); submit(); await screen.findByText("已核对本次操作记录并回读当前售后状态。"); expect(s.writes[0]?.body.logistics).toEqual({ carrier: "测试物流", trackingNo: "LOCAL-12345" });
  });
  it("never calls a refund task accepted message an actual refund completion", async () => {
    identity.get.mockResolvedValue({ ...session, user: { ...session.user, app_metadata: { role: "admin" } } }); const s = transport("platform", { ...original, status: "approved_pending_refund", approved_amount: 20 }); render(<AfterSalesOperationsPage role="platform" onBack={() => {}}/>); await review("准备退款"); note(); submit(); await screen.findByText(/已核对本次退款任务记录/); expect(screen.getByRole("region", { name: "当前售后详情" })).toHaveTextContent("退款处理中"); expect(s.writes).toHaveLength(1);
  });
  it("fences a late write after logout and does not read proof with another account", async () => {
    const s = transport(); let resolve!: () => void; s.delay(new Promise<void>(done => { resolve = done; })); render(<AfterSalesOperationsPage role="merchant" onBack={() => {}}/>); await review(); note(); submit(); await waitFor(() => expect(s.writes).toHaveLength(1)); act(() => authListener(null)); await screen.findByText(/请使用店铺管理账号/); const count = s.send.mock.calls.length; await act(async () => { resolve(); }); expect(s.send).toHaveBeenCalledTimes(count); expect(screen.queryByRole("region", { name: "当前售后详情" })).toBeNull();
  });
  it("blocks platform access without AAL2 before any queue request", async () => {
    const s = transport(); identity.get.mockResolvedValue({ ...session, assuranceLevel: "aal1", user: { ...session.user, app_metadata: { role: "admin" } } }); render(<AfterSalesOperationsPage role="platform" onBack={() => {}}/>); await screen.findByText(/平台售后需要管理身份及双重验证/); expect(s.send).not.toHaveBeenCalled();
  });
  it("masks merchant state immediately when switching the page role", async () => {
    const s = transport(); const view = render(<AfterSalesOperationsPage role="merchant" onBack={() => {}}/>); await review(); view.rerender(<AfterSalesOperationsPage role="platform" onBack={() => {}}/>); expect(screen.queryByRole("region", { name: "当前售后详情" })).toBeNull(); await screen.findByText(/平台售后需要管理身份及双重验证/); expect(s.writes).toHaveLength(0);
  });
  it("does not revive a revoked connection during merchant-platform-merchant identity lookup", async () => {
    transport(); const view = render(<AfterSalesOperationsPage role="merchant" onBack={() => {}}/>); await review(); note();
    identity.get.mockImplementation(() => new Promise<AuthSession>(() => {}));
    view.rerender(<AfterSalesOperationsPage role="platform" onBack={() => {}}/>);
    view.rerender(<AfterSalesOperationsPage role="merchant" onBack={() => {}}/>);
    expect(screen.queryByRole("region", { name: "当前售后详情" })).toBeNull(); expect(screen.queryByRole("textbox", { name: /处理说明/ })).toBeNull();
    act(() => authListener(session)); await screen.findByRole("button", { name: "受理" }); expect(screen.queryByRole("textbox", { name: /处理说明/ })).toBeNull();
  });
});
