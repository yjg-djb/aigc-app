import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MerchantOrderManagementPage } from "../../src/app/components/MerchantOrderManagementPage";
import type { AuthSession } from "../../src/app/services/identity";
import { actorId, command, deferred, detail, merchantId, queue, shipped, store } from "../fixtures/merchant-fulfillment";
const identity = vi.hoisted(() => ({ get: vi.fn(), subscribe: vi.fn() }));
vi.mock("../../src/app/services/identity", () => ({ getCurrentSession: identity.get, onAuthStateChange: identity.subscribe }));
vi.mock("../../src/app/features/after-sales/AfterSalesOperationsPage", () => ({ AfterSalesOperationsPage: ({ onBack }: { onBack: () => void }) => <button onClick={onBack}>返回测试店铺订单</button> }));
const session: AuthSession = { access_token: "synthetic-merchant", assuranceLevel: "aal2", authenticationMethods: ["otp"], user: { id: actorId, app_metadata: { role: "merchant" }, user_metadata: {} } };
let authListener: (session: AuthSession | null) => void;
beforeEach(() => { identity.get.mockResolvedValue(session); identity.subscribe.mockImplementation((fn: typeof authListener) => { authListener = fn; return () => {}; }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });
function transport() {
  let current = detail, lost = false, failRead = false, stale = false, failList = false;
  const writes: { key: string; body: unknown }[] = [];
  const send = vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url, "https://example.test").pathname;
    if (path === "/api/merchant/store") return new Response(JSON.stringify({ store }));
    if (path === "/api/merchant/orders") { if (failList) throw Error("list offline"); return new Response(JSON.stringify(queue)); }
    if (init?.method === "PATCH") {
      const key = new Headers(init.headers).get("Idempotency-Key")!; writes.push({ key, body: JSON.parse(String(init.body)) }); current = shipped;
      if (lost) { lost = false; throw new TypeError("lost write"); }
      return new Response(JSON.stringify(shipped), { headers: { "X-Idempotency-Key": key, "X-Idempotency-Replayed": String(writes.length > 1) } });
    }
    if (failRead && writes.length) throw new TypeError("detail offline");
    return new Response(JSON.stringify(stale && writes.length ? detail : current));
  });
  vi.stubGlobal("fetch", send);
  return { writes, send, lose: () => { lost = true; }, failRead: () => { failRead = true; }, stale: () => { stale = true; }, recover: () => { failRead = false; stale = false; }, failList: () => { failList = true; }, advance: () => { current = shipped; } };
}
async function openOrder() { fireEvent.click(await screen.findByRole("button", { name: /OD-LOCAL-ONLY/ })); await screen.findByRole("button", { name: "确认发货" }); }
function fill() { fireEvent.change(screen.getByRole("textbox", { name: "物流公司" }), { target: { value: command.tracking_carrier } }); fireEvent.change(screen.getByRole("textbox", { name: "运单号" }), { target: { value: command.tracking_no } }); fireEvent.change(screen.getByRole("textbox", { name: "履约备注" }), { target: { value: command.note } }); }
describe("merchant fulfillment page authority", () => {
  it("console layout ships from the order table and then waits for the buyer, using the same authoritative writes", async () => {
    const s = transport(); render(<MerchantOrderManagementPage store={store} onBack={() => {}} layout="console"/>);
    const row = (await screen.findByText(/OD-LOCAL-ONLY/)).closest("tr")!; fireEvent.click(row.querySelector("button")!);
    const panel = await screen.findByRole("complementary", { name: "订单详情" });
    fireEvent.change(screen.getByLabelText("物流公司 *"), { target: { value: command.tracking_carrier } }); fireEvent.change(screen.getByLabelText("运单号 *"), { target: { value: command.tracking_no } });
    fireEvent.change(screen.getByLabelText("履约备注（选填）"), { target: { value: command.note } });
    fireEvent.click(screen.getByRole("button", { name: "确认发货" }));
    expect(await screen.findByText("等待买家确认收货")).toBeVisible(); expect(screen.queryByRole("button", { name: "确认完成" })).toBeNull();
    expect(s.writes).toHaveLength(1); expect(s.writes[0]!.body).toMatchObject({ action: "ship", tracking_no: command.tracking_no }); expect(panel).toBeInTheDocument();
  });

  it("ships through the typed transport and displays only confirmed authoritative detail", async () => {
    const s = transport(); render(<MerchantOrderManagementPage store={store} onBack={() => {}}/>); await openOrder(); fill(); fireEvent.click(screen.getByRole("button", { name: "确认发货" }));
    await screen.findByText(/权威状态确认/); expect(screen.getByText("等待买家确认收货")).toBeVisible(); expect(screen.queryByRole("button", { name: "确认完成" })).toBeNull(); expect(s.writes).toHaveLength(1); expect(screen.getByText(/LOCAL123456/)).toBeVisible();
  });
  it("retains and locks an uncertain shipping intent, then explicitly retries the same body/key", async () => {
    const s = transport(); s.lose(); render(<MerchantOrderManagementPage store={store} onBack={() => {}}/>); await openOrder(); fill(); fireEvent.click(screen.getByRole("button", { name: "确认发货" }));
    await screen.findByRole("button", { name: "使用原操作重试" }); expect(screen.getByRole("button", { name: "返回订单列表" })).toBeDisabled(); expect(screen.getByRole("button", { name: "店铺售后" })).toBeDisabled(); expect(screen.getByRole("textbox", { name: "运单号" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "使用原操作重试" })); await screen.findByText(/权威状态确认/); expect(s.writes).toHaveLength(2); expect(s.writes[0]).toEqual(s.writes[1]);
  });
  it.each(["stale", "read-failure"])("does not mark %s as confirmed and recovery only reads", async mode => {
    const s = transport(); if (mode === "stale") s.stale(); else s.failRead(); render(<MerchantOrderManagementPage store={store} onBack={() => {}}/>); await openOrder(); fill(); fireEvent.click(screen.getByRole("button", { name: "确认发货" }));
    await screen.findByRole("button", { name: "仅重读履约结果" }); expect(screen.queryByText(/权威状态确认/)).toBeNull(); expect(screen.getByDisplayValue(command.tracking_no)).toBeDisabled();
    s.recover(); fireEvent.click(screen.getByRole("button", { name: "仅重读履约结果" })); await screen.findByText(/权威状态确认/); expect(s.writes).toHaveLength(1);
  });
  it("keeps confirmed detail when the following queue refresh fails", async () => {
    const s = transport(); render(<MerchantOrderManagementPage store={store} onBack={() => {}}/>); await openOrder(); fill(); s.failList(); fireEvent.click(screen.getByRole("button", { name: "确认发货" }));
    await screen.findByText(/权威状态确认/); expect(screen.getByText("等待买家确认收货")).toBeVisible(); expect(screen.queryByRole("button", { name: "确认完成" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "返回订单列表" })); expect(await screen.findByRole("alert")).toHaveTextContent("list offline");
  });
  it("re-reads the selected fulfillment after returning from after-sales, without writing", async () => {
    const s = transport(); render(<MerchantOrderManagementPage store={store} onBack={() => {}}/>); await openOrder(); fireEvent.click(screen.getByRole("button", { name: "店铺售后" })); s.advance(); fireEvent.click(screen.getByRole("button", { name: "返回测试店铺订单" }));
    await screen.findByText("等待买家确认收货"); expect(s.writes).toHaveLength(0);
  });
  it("refreshes explicitly without generating a mutation", async () => {
    const s = transport(); render(<MerchantOrderManagementPage store={store} onBack={() => {}}/>); await openOrder(); s.advance(); fireEvent.click(screen.getByRole("button", { name: "刷新当前履约详情" }));
    await screen.findByText("等待买家确认收货"); expect(s.writes).toHaveLength(0);
  });
  it("discards a late shipping response after account invalidation and does not send from old callbacks", async () => {
    const s = transport(), pending = deferred<Response>(); render(<MerchantOrderManagementPage store={store} onBack={() => {}}/>); await openOrder(); fill(); s.send.mockImplementationOnce(() => pending.promise);
    fireEvent.click(screen.getByRole("button", { name: "确认发货" })); act(() => authListener(null));
    expect(await screen.findByText(/请使用当前店铺管理账号/)).toBeVisible(); const count = s.send.mock.calls.length;
    await act(async () => { pending.resolve(new Response(JSON.stringify(shipped), { headers: { "X-Idempotency-Key": merchantId(60), "X-Idempotency-Replayed": "false" } })); });
    expect(screen.queryByText(/权威状态确认/)).toBeNull(); expect(s.send).toHaveBeenCalledTimes(count);
  });
  it("immediately masks old store detail when the store binding changes", async () => {
    transport(); const view = render(<MerchantOrderManagementPage store={store} onBack={() => {}}/>); await openOrder(); view.rerender(<MerchantOrderManagementPage store={{ ...store, id: merchantId(90) }} onBack={() => {}}/>);
    expect(screen.queryByRole("button", { name: "确认发货" })).toBeNull(); expect(await screen.findByRole("alert")).toHaveTextContent("店铺归属");
  });
  it("coalesces two clicks before the pending state is painted", async () => {
    const s = transport(); render(<MerchantOrderManagementPage store={store} onBack={() => {}}/>); await openOrder(); fill(); const button = screen.getByRole("button", { name: "确认发货" });
    act(() => { button.click(); button.click(); }); await screen.findByText(/权威状态确认/); expect(s.writes).toHaveLength(1);
  });
});
