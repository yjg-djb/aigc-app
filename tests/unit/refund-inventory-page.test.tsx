import React from "react";
import { webcrypto } from "node:crypto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AfterSalesOperationsPage } from "../../src/app/features/after-sales/AfterSalesOperationsPage";
import { afterSaleFingerprint, normalizeRefundInventoryCompensation, normalizeRefundInventoryCompensationAction } from "../../server/context/after-sales";
import type { AuthSession } from "../../src/app/services/identity";
import { actorId, reviewerId, refundId, inventoryDetail, inventoryPending, inventoryApproved, inventorySummary, inventoryPage, createCommand, reviewCommand, createProof, reviewProof, pendingCompensation, approvedCompensation, deferred } from "../fixtures/refund-inventory";
const identity = vi.hoisted(() => ({ get: vi.fn(), subscribe: vi.fn() }));
vi.mock("../../src/app/services/identity", () => ({ getCurrentSession: identity.get, onAuthStateChange: identity.subscribe }));
const session: AuthSession = { access_token: "synthetic-inventory-session", assuranceLevel: "aal2", authenticationMethods: ["otp"], user: { id: actorId, app_metadata: { role: "admin" }, user_metadata: {} } };
let authListener: (value: AuthSession | null) => void;
beforeEach(() => { vi.stubGlobal("crypto", webcrypto); identity.get.mockResolvedValue(session); identity.subscribe.mockImplementation((listener: typeof authListener) => { authListener = listener; return () => {}; }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });
function transport(initial = inventoryDetail, actor = actorId) {
  let current = initial, canManage = true, lost = false, proofOffline = false, stale = false, overviewOffline = false, delay: Promise<void> | null = null;
  const writes: { key: string; body: Record<string, unknown> }[] = [];
  const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  const send = vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url, "https://example.test").pathname;
    if (path.endsWith("/access")) return reply({ source: "postgres", userId: actor, permissions: ["platform.after_sales.read", ...(canManage ? ["platform.after_sales.manage"] : [])] });
    if (path.endsWith("/after-sales")) return reply({ items: [], next_cursor: null });
    if (path.endsWith("/summary")) { if (overviewOffline && writes.length) throw new TypeError("summary offline"); return reply(inventorySummary); }
    if (path.endsWith("/effects")) return reply({ ...inventoryPage, items: [current] });
    if (init?.method === "POST") {
      const key = new Headers(init.headers).get("Idempotency-Key")!, body = JSON.parse(String(init.body)) as Record<string, unknown>; writes.push({ key, body }); if (delay) await delay;
      const create = path.endsWith("/compensations"); current = create ? inventoryPending : inventoryApproved;
      if (lost) { lost = false; throw new TypeError("response lost"); }
      return reply(create ? pendingCompensation : approvedCompensation, create ? 201 : 200);
    }
    if (path.includes("/compensation-receipts/")) {
      if (proofOffline) throw new TypeError("proof offline"); const write = writes.at(-1)!;
      const create = "order_item_ids" in write.body;
      return reply({ ...(create ? createProof : reviewProof), idempotencyKey: write.key, requestFingerprint: afterSaleFingerprint(create ? { refundId, ...normalizeRefundInventoryCompensation(write.body) } : { id: pendingCompensation.id, ...normalizeRefundInventoryCompensationAction(write.body) }) });
    }
    if (path.endsWith(`/effects/${refundId}`)) return reply(stale && writes.length ? initial : current);
    throw new Error(`Unexpected synthetic route ${path}`);
  });
  vi.stubGlobal("fetch", send);
  return { writes, send, lose: () => { lost = true; }, proofOffline: () => { proofOffline = true; }, stale: () => { stale = true; }, overviewOffline: () => { overviewOffline = true; }, readonly: () => { canManage = false; }, recover: () => { proofOffline = false; stale = false; }, delay: (value: Promise<void>) => { delay = value; } };
}
async function open() { render(<AfterSalesOperationsPage role="platform" onBack={() => {}}/>); fireEvent.click(await screen.findByRole("button", { name: /库存对账/ })); fireEvent.click(await screen.findByRole("button", { name: "查看权威详情" })); await screen.findByRole("region", { name: "受控库存补偿" }); }
function fillCreate() { for (const checkbox of screen.getAllByRole("checkbox")) fireEvent.click(checkbox); fireEvent.change(screen.getByRole("textbox", { name: /申请核对原因/ }), { target: { value: createCommand.reason } }); }
function submitCreate() { fireEvent.click(screen.getByRole("button", { name: "提交双人复核" })); }
const createdNotice = "已核对本次补偿申请和审计记录，复核状态请查看下方记录。";
describe("inventory compensation actual platform page", () => {
  it("locks the original form, detail and navigation after a lost response, then uses the same key", async () => {
    const s = transport(); s.lose(); await open(); fillCreate(); submitCreate(); await screen.findByRole("button", { name: "使用原操作重试" });
    for (const name of ["返回平台订单", "售后队列", "金额分配", "关闭退款库存详情", "刷新退款库存对账", "刷新当前库存详情", "已回库"]) expect(screen.getByRole("button", { name })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: /申请核对原因/ })).toBeDisabled(); expect(screen.getByRole("textbox", { name: /申请核对原因/ })).toHaveValue(createCommand.reason); for (const checkbox of screen.getAllByRole("checkbox")) { expect(checkbox).toBeDisabled(); expect(checkbox).toBeChecked(); }
    fireEvent.click(screen.getByRole("button", { name: "使用原操作重试" })); await screen.findByText(createdNotice); expect(s.writes).toHaveLength(2); expect(s.writes[1]).toEqual(s.writes[0]); expect(screen.getByRole("button", { name: "批准补偿" })).toBeDisabled(); await screen.findByText(/你是本次申请人/);
  });
  it.each(["proof", "stale"])("retains an unconfirmed %s result and recovers by GET after manage permission is revoked", async mode => {
    const s = transport(); if (mode === "proof") s.proofOffline(); else s.stale(); await open(); fillCreate(); submitCreate(); await screen.findByRole("button", { name: "仅重读补偿结果" }); await waitFor(() => expect(screen.getByRole("button", { name: "仅重读补偿结果" })).toBeEnabled()); expect(screen.queryByText(createdNotice)).toBeNull();
    s.readonly(); s.recover(); fireEvent.click(screen.getByRole("button", { name: "仅重读补偿结果" })); await screen.findByText(createdNotice); expect(s.writes).toHaveLength(1); await screen.findByText(/当前账号具有查看权限/);
  });
  it("shows read-only detail with unavailable mutations", async () => { const s = transport(); s.readonly(); await open(); await screen.findByText(/当前账号具有查看权限/); expect(screen.getByRole("button", { name: "提交双人复核" })).toBeDisabled(); expect(screen.getByRole("textbox", { name: /申请核对原因/ })).toBeDisabled(); expect(s.writes).toHaveLength(0); });
  it("queries the original proof after a lost write when manage permission has been revoked", async () => { const s = transport(); s.lose(); await open(); fillCreate(); submitCreate(); await screen.findByRole("button", { name: "使用原操作重试" }); s.readonly(); fireEvent.click(screen.getByRole("button", { name: "使用原操作重试" })); await screen.findByText(createdNotice); expect(s.writes).toHaveLength(1); await screen.findByText(/当前账号具有查看权限/); });
  it("checks changed permission before posting a previously editable form", async () => { const s = transport(); await open(); fillCreate(); s.readonly(); submitCreate(); await screen.findByText(/没有申请或复核权限/); expect(s.writes).toHaveLength(0); expect(screen.getByRole("textbox", { name: /申请核对原因/ })).toBeDisabled(); });
  it("requires another actor and confirms review against its audit event", async () => {
    identity.get.mockResolvedValue({ ...session, user: { ...session.user, id: reviewerId } }); const s = transport(inventoryPending, reviewerId); await open(); fireEvent.change(screen.getByRole("textbox", { name: /复核说明/ }), { target: { value: reviewCommand.note } }); fireEvent.click(screen.getByRole("button", { name: "批准补偿" })); await screen.findByText("已核对本次补偿复核结果和服务端审计记录。"); expect(s.writes).toHaveLength(1); expect(s.writes[0]?.body.action).toBe("approve");
  });
  it("keeps confirmed detail when overview refresh fails", async () => { const s = transport(); s.overviewOffline(); await open(); fillCreate(); submitCreate(); await screen.findByText(createdNotice); await screen.findByText(/队列汇总更新失败/); expect(screen.getByRole("region", { name: "受控库存补偿" })).toHaveTextContent("待另一位 AAL2 管理员复核"); expect(s.writes).toHaveLength(1); });
  it("does not continue old writes or proof reads after logout and an A-B-A change", async () => {
    const s = transport(), delayed = deferred<void>(); s.delay(delayed.promise); await open(); fillCreate(); submitCreate(); await waitFor(() => expect(s.writes).toHaveLength(1));
    act(() => authListener(null)); await screen.findByText(/平台售后需要管理身份/); act(() => authListener({ ...session, user: { ...session.user, id: reviewerId } })); act(() => authListener(session));
    await screen.findByRole("button", { name: "售后队列" }); await waitFor(() => expect(s.send.mock.calls.filter(([url]) => String(url).endsWith("/access")).length).toBeGreaterThan(3)); const count = s.send.mock.calls.length; await act(async () => { delayed.resolve(); }); expect(s.send).toHaveBeenCalledTimes(count); expect(screen.queryByText(createdNotice)).toBeNull(); expect(screen.queryByRole("button", { name: "仅重读补偿结果" })).toBeNull();
  });
});


