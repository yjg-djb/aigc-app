import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readLocalDb:vi.fn(),
  requirePlatformPermission:vi.fn(),
  requireStoreManager:vi.fn(),
  supabaseRpc:vi.fn(),
}));

vi.mock("../../server/config.mjs", () => ({ configured:false }));
vi.mock("../../server/auth.mjs", () => ({ requirePlatformPermission:mocks.requirePlatformPermission, requireStoreManager:mocks.requireStoreManager }));
vi.mock("../../server/repositories/data.mjs", () => ({
  readLocalDb:mocks.readLocalDb,
  supabaseRequest:vi.fn(),
  supabaseRpc:mocks.supabaseRpc,
}));

import { handleSettlementRoutes } from "../../server/routes/settlements.mjs";

function responseRecorder() {
  let status;
  let payload;
  return {
    response:{ writeHead(value) { status = value; }, end(body) { payload = JSON.parse(body); } },
    result:() => ({ status, payload }),
  };
}

describe("settlement routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireStoreManager.mockResolvedValue({ user:{ id:"merchant-1" }, store:{ id:"store-1" } });
    mocks.requirePlatformPermission.mockResolvedValue({ user:{ id:"admin-1" }, access:{ permissions:["*"] } });
    mocks.readLocalDb.mockResolvedValue({
      stores:[{ id:"store-1", commission_rate:0.1, settlement_delay_days:0 }],
      orders:[{ id:"order-1", currency:"CNY" }],
      orderFulfillments:[{ id:"fulfillment-1", store_id:"store-1", order_id:"order-1", status:"completed", subtotal:100, completed_at:"2026-07-28T00:00:00.000Z" }, { id:"foreign", store_id:"store-2", order_id:"order-2", status:"completed", subtotal:999, completed_at:"2026-07-28T00:00:00.000Z" }],
      afterSaleRequests:[],
      paymentRefunds:[],
    });
  });

  it("returns only the authenticated merchant store ledger", async () => {
    const recorder = responseRecorder();
    await handleSettlementRoutes({ method:"GET" }, recorder.response, new URL("http://localhost/api/merchant/settlements"));
    expect(mocks.requireStoreManager).toHaveBeenCalledOnce();
    expect(recorder.result().status).toBe(200);
    expect(recorder.result().payload.summary).toMatchObject({ gross_sales:100, commission_fees:10, net_total:90 });
    expect(recorder.result().payload.items.every(item => item.store_id === "store-1")).toBe(true);
  });

  it("ignores unrelated paths", async () => {
    expect(await handleSettlementRoutes({ method:"GET" }, {}, new URL("http://localhost/api/merchant/orders"))).toBe(false);
    expect(mocks.requireStoreManager).not.toHaveBeenCalled();
  });

  it("keeps platform batch listing behind administrator authorization", async () => {
    const recorder = responseRecorder();
    await handleSettlementRoutes({ method:"GET" }, recorder.response, new URL("http://localhost/api/admin/settlement-batches"));
    expect(mocks.requirePlatformPermission).toHaveBeenCalledWith(expect.anything(), "platform.finance.read");
    expect(recorder.result()).toEqual({ status:200, payload:{ items:[] } });
  });

  it("keeps reconciliation and adjustment lists behind administrator authorization", async () => {
    const reconciliation = responseRecorder();
    await handleSettlementRoutes({ method:"GET" }, reconciliation.response, new URL("http://localhost/api/admin/settlement-reconciliations"));
    const adjustments = responseRecorder();
    await handleSettlementRoutes({ method:"GET" }, adjustments.response, new URL("http://localhost/api/admin/settlement-adjustments"));
    expect(mocks.requirePlatformPermission).toHaveBeenCalledTimes(2);
    expect(mocks.requirePlatformPermission).toHaveBeenNthCalledWith(1, expect.anything(), "platform.finance.read");
    expect(mocks.requirePlatformPermission).toHaveBeenNthCalledWith(2, expect.anything(), "platform.finance.read");
    expect(reconciliation.result()).toEqual({ status:200, payload:{ items:[] } });
    expect(adjustments.result()).toEqual({ status:200, payload:{ items:[] } });
  });
});
