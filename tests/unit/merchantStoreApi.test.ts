import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequest = vi.hoisted(() => vi.fn());
vi.mock("../../src/app/services/api/client", () => ({ apiRequest }));

import { updateMerchantStoreProfile } from "../../src/app/services/api/catalog";

describe("merchant store profile api", () => {
  beforeEach(() => vi.clearAllMocks());

  it("updates only the authenticated merchant store endpoint", async () => {
    const input = {
      name:"更新后的店铺",
      description:"这是更新后的店铺介绍，包含足够的经营范围与服务信息。",
      contact_name:"新联系人",
      contact_phone:"13900000000",
      product_categories:["服装鞋帽"],
      qualification_url:"https://example.com/license.pdf",
      fulfillment_note:"七天内完成生产与发货。",
    };
    const store = { id:"store-1", slug:"store-1", store_type:"merchant", status:"active", ...input };
    apiRequest.mockResolvedValue({ store });

    await expect(updateMerchantStoreProfile(input)).resolves.toEqual(store);
    expect(apiRequest).toHaveBeenCalledWith("/api/merchant/store", {
      method:"PATCH",
      body:JSON.stringify(input),
    });
  });
});
