import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResourceMarketplacePage } from "../../src/app/pages/MarketplacePage";
import type { MerchantStore } from "../../src/app/services/api";

afterEach(cleanup);

const merchantStore: MerchantStore = {
  id: "store-role-test",
  name: "角色测试店",
  slug: "role-test-store",
  store_type: "merchant",
  status: "active",
};

function renderMarketplace({
  store = null,
  canReviewStores = false,
}: {
  store?: MerchantStore | null;
  canReviewStores?: boolean;
} = {}) {
  render(
    <ResourceMarketplacePage
      products={[]}
      catalogLoading={false}
      merchantStore={store}
      canReviewStores={canReviewStores}
      onStoreChanged={vi.fn().mockResolvedValue(undefined)}
      onRefreshCatalog={vi.fn().mockResolvedValue(undefined)}
      onDetail={vi.fn()}
      onNavigate={vi.fn()}
      onCustomize={vi.fn()}
      onCheckout={vi.fn()}
      savedIds={new Set()}
      onToggleSave={vi.fn()}
      cartIds={[]}
      cartItems={[]}
      onAddToCart={vi.fn()}
      onRemoveFromCart={vi.fn()}
      onQuantityChange={vi.fn()}
    />,
  );
}

describe("market role entrypoints", () => {
  it("keeps merchant and platform management out of the consumer entry", () => {
    renderMarketplace();

    expect(screen.getByRole("button", { name:"申请开通店铺" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"店铺商品管理" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"店铺订单管理" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台店铺审核" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台订单管理" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台商品审核" })).not.toBeInTheDocument();
  });

  it("gives merchants only their own product and fulfillment entries", () => {
    renderMarketplace({ store:merchantStore });

    expect(screen.getByRole("button", { name:"店铺商品管理" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name:"店铺订单管理" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"申请开通店铺" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台店铺审核" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台订单管理" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台商品审核" })).not.toBeInTheDocument();
  });

  it("shows all platform review entries only when the trusted admin flag is present", () => {
    renderMarketplace({ canReviewStores:true });

    expect(screen.getByRole("button", { name:"平台店铺审核" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name:"平台订单管理" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name:"平台商品审核" })).toBeInTheDocument();
  });
});
