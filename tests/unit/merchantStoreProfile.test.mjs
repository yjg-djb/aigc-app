import { describe, expect, it } from "vitest";

import { normalizeMerchantStoreProfile } from "../../server/services/catalog.mjs";

describe("merchant store profile normalization", () => {
  const current = {
    id:"store-1",
    name:"原店铺",
    description:"这是一个已经通过平台审核并正常经营的测试店铺。",
    application:{
      entity_type:"company",
      entity_name:"测试经营主体",
      contact_name:"原联系人",
      contact_phone:"13800000000",
      product_categories:["服装鞋帽"],
      agreement_version:"2026-07",
    },
  };

  it("updates editable profile fields without replacing locked application identity", () => {
    const result = normalizeMerchantStoreProfile({
      name:"更新后的店铺",
      description:"这是更新后的店铺介绍，包含足够的经营范围与服务信息。",
      contact_name:"新联系人",
      contact_phone:"13900000000",
      product_categories:["服装鞋帽", "服装鞋帽", "箱包皮具"],
      qualification_url:"https://example.com/license.pdf",
      fulfillment_note:"订单确认后七天内完成生产、质检与发货。",
    }, current);

    expect(result.application.entity_name).toBe("测试经营主体");
    expect(result.application.agreement_version).toBe("2026-07");
    expect(result.application.product_categories).toEqual(["服装鞋帽", "箱包皮具"]);
    expect(result.application.qualification_url).toBe("https://example.com/license.pdf");
  });

  it("rejects unsafe URLs and incomplete required fields", () => {
    expect(() => normalizeMerchantStoreProfile({
      name:"更新后的店铺",
      description:"这是更新后的店铺介绍，包含足够的经营范围与服务信息。",
      contact_name:"新联系人",
      contact_phone:"13900000000",
      product_categories:["服装鞋帽"],
      qualification_url:"javascript:alert(1)",
    }, current)).toThrow("资质证明需要填写完整的 http(s) 地址");
  });
});
