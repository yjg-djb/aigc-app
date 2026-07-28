import { describe, expect, it } from "vitest";
import {
  finalizeMerchantProductPatch,
  normalizeProduct,
  planProductReview,
} from "../../server/context/catalog-policy.mjs";
import { normalizeStoreApplication, planStoreReview } from "../../server/context/store-policy.mjs";

const now = "2026-07-28T02:00:00.000Z";
const store = { id:"store-1", name:"测试店铺", store_type:"merchant" };

describe("catalog and store policies", () => {
  it("requires publishable product data before review submission", () => {
    expect(() => normalizeProduct({
      name:"戒指",
      category:"戒指",
      status:"pending_review",
      base_price:120,
      cover_url:"",
    }, store, { createId:() => "product-1", createSku:() => "SKU-1", now })).toThrow("商品主图");
  });

  it("prevents editing reviewed content while keeping an active product active", () => {
    expect(() => finalizeMerchantProductPatch(
      { status:"active", name:"旧名称" },
      { name:"新名称" },
      { name:"新名称", updated_at:now },
      now,
    )).toThrow("必须重新提交审核");
  });

  it("requires active stores and pending records for approvals", () => {
    expect(() => planProductReview(
      { status:"pending_review", name:"戒指", category:"戒指", base_price:120, cover_url:"/ring.png", stores:{ status:"disabled" } },
      { decision:"approve" },
      "admin-1",
      now,
    )).toThrow("店铺不是正常营业状态");
    expect(() => planStoreReview({ status:"active" }, { decision:"approve" }, "admin-1", now)).toThrow("只有待审核申请");
  });

  it("normalizes a complete store application without accepting an unchecked agreement", () => {
    const input = {
      name:"设计店铺",
      store_type:"merchant",
      entity_type:"individual",
      entity_name:"张三工作室",
      contact_name:"张三",
      contact_phone:"13800138000",
      description:"专注原创定制设计与小批量生产服务，提供完整售后支持。",
      product_categories:["戒指"],
    };
    expect(() => normalizeStoreApplication(input, now)).toThrow("同意平台商家规范");
    expect(normalizeStoreApplication({ ...input, accept_agreement:true }, now).status).toBe("pending");
  });
});
