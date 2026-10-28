import { describe, expect, it } from "vitest";
import { normalizeStoreProfile, type MerchantStore } from "../../server/context/merchant-catalog.ts";

const current = { name: "日常衣橱", description: "从纯色 T 恤到日常长裤，探索你的穿搭灵感。", logo_url: "/mobile-candidate/static/experience-catalog-v1/tshirt-01.mobile-v1.jpg" } as MerchantStore;

describe("store profile logo", () => {
  it("keeps an unchanged platform-hosted logo and requires HTTPS only for a new one", () => {
    expect(normalizeStoreProfile({ name: "日常衣橱 2", logo_url: current.logo_url }, current).logo_url).toBe(current.logo_url);
    expect(normalizeStoreProfile({ name: "日常衣橱 2" }, current).logo_url).toBe(current.logo_url);
    const uploaded = "https://staging.fcztcx.com/mobile-candidate/app-api/api/store-product-photos/2efaff24-4cd4-58a4-8401-06f2099347ff/" + "a".repeat(64) + ".jpg";
    expect(normalizeStoreProfile({ logo_url: uploaded }, current).logo_url).toBe(uploaded);
    expect(() => normalizeStoreProfile({ logo_url: "/other/relative.png" }, current)).toThrow(expect.objectContaining({ code: "MERCHANT_URL_INVALID" }));
    expect(normalizeStoreProfile({ logo_url: "" }, current).logo_url).toBeNull();
  });
});
