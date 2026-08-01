import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readLocalDb:vi.fn(),
  requestUser:vi.fn(),
  requirePlatformPermission:vi.fn(),
  requireStoreManager:vi.fn(),
  writeLocalDb:vi.fn(),
}));

vi.mock("../../server/config.mjs", () => ({
  configured:{ database:false },
}));
vi.mock("../../server/auth.mjs", () => ({
  requestUser:mocks.requestUser,
  requirePlatformPermission:mocks.requirePlatformPermission,
  requireStoreManager:mocks.requireStoreManager,
}));
vi.mock("../../server/repositories/data.mjs", () => ({
  readLocalDb:mocks.readLocalDb,
  supabaseRequest:vi.fn(),
  writeLocalDb:mocks.writeLocalDb,
}));
vi.mock("../../server/services/refund-provider.mjs", () => ({
  resolveRefundProviderState:() => ({ configured:false }),
}));
vi.mock("../../server/services/refund-results.mjs", () => ({
  dispatchConfiguredRefund:vi.fn(),
}));

import { handleAfterSaleRoutes } from "../../server/routes/after-sales.mjs";

const requestId = "11111111-1111-4111-8111-111111111111";
const consumerId = "22222222-2222-4222-8222-222222222222";
const merchantId = "33333333-3333-4333-8333-333333333333";
const storeId = "44444444-4444-4444-8444-444444444444";

function responseRecorder() {
  let status;
  let payload;
  return {
    response:{
      writeHead(value) { status = value; },
      end(body) { payload = JSON.parse(body); },
    },
    result:() => ({ status, payload }),
  };
}

describe("after-sale conversation routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requestUser.mockResolvedValue({ id:consumerId });
    mocks.requireStoreManager.mockResolvedValue({
      user:{ id:merchantId },
      store:{ id:storeId },
    });
    mocks.requirePlatformPermission.mockResolvedValue({ user:{ id:"admin-1" } });
    mocks.readLocalDb.mockResolvedValue({
      afterSaleRequests:[{
        id:requestId,
        user_id:consumerId,
        store_id:storeId,
      }],
      afterSaleMessageReads:[],
      afterSaleMessages:[
        {
          id:"55555555-5555-4555-8555-555555555555",
          request_id:requestId,
          sender_id:merchantId,
          sender_role:"merchant",
          audience:"participants",
          body:"公开处理回复",
          attachment_refs:[],
          created_at:"2026-07-31T03:20:00.000Z",
        },
        {
          id:"66666666-6666-4666-8666-666666666666",
          request_id:requestId,
          sender_id:merchantId,
          sender_role:"merchant",
          audience:"merchant_platform",
          body:"商家与平台协作备注",
          attachment_refs:[],
          created_at:"2026-07-31T03:21:00.000Z",
        },
        {
          id:"77777777-7777-4777-8777-777777777777",
          request_id:requestId,
          sender_id:"admin-1",
          sender_role:"platform",
          audience:"platform_internal",
          body:"平台内部调查结论",
          attachment_refs:[],
          created_at:"2026-07-31T03:22:00.000Z",
        },
      ],
    });
  });

  it("returns only participant-visible messages to the owning consumer", async () => {
    const recorder = responseRecorder();
    await handleAfterSaleRoutes(
      { method:"GET" },
      recorder.response,
      new URL(`http://localhost/api/after-sales/${requestId}/messages`),
    );
    expect(recorder.result().status).toBe(200);
    expect(recorder.result().payload.items.map(item => item.body)).toEqual(["公开处理回复"]);
    expect(mocks.requestUser).toHaveBeenCalledOnce();
  });

  it("lets a store manager see merchant-platform notes but not platform-internal notes", async () => {
    const recorder = responseRecorder();
    await handleAfterSaleRoutes(
      { method:"GET" },
      recorder.response,
      new URL(`http://localhost/api/merchant/after-sales/${requestId}/messages`),
    );
    expect(recorder.result().payload.items.map(item => item.body)).toEqual([
      "商家与平台协作备注",
      "公开处理回复",
    ]);
    expect(mocks.requireStoreManager).toHaveBeenCalledOnce();
  });

  it("keeps the complete conversation behind platform read permission", async () => {
    const recorder = responseRecorder();
    await handleAfterSaleRoutes(
      { method:"GET" },
      recorder.response,
      new URL(`http://localhost/api/admin/after-sales/${requestId}/messages`),
    );
    expect(mocks.requirePlatformPermission).toHaveBeenCalledWith(
      expect.anything(),
      "platform.after_sales.read",
    );
    expect(recorder.result().payload.items).toHaveLength(3);
  });
});
