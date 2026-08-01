import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResourceMarketplacePage } from "../../src/app/pages/MarketplacePage";
import { PRODUCTS, type ProductItem } from "../../src/app/domain/catalog";
import type { MerchantStore } from "../../src/app/services/api";

vi.mock("../../src/app/hooks/useMarketExperience",()=>({
  useMarketExperience:()=>({ experience:null,loading:false,error:"",reload:vi.fn() }),
}));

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
  products = [],
}: {
  store?: MerchantStore | null;
  canReviewStores?: boolean;
  products?: ProductItem[];
} = {}) {
  const onOpenPlatformAdmin = vi.fn();
  render(
    <ResourceMarketplacePage
      products={products}
      catalogLoading={false}
      merchantStore={store}
      canReviewStores={canReviewStores}
      onRefreshCatalog={vi.fn().mockResolvedValue(undefined)}
      onOpenMerchantWorkbench={vi.fn()}
      onOpenPlatformAdmin={onOpenPlatformAdmin}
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
  return { onOpenPlatformAdmin };
}

describe("market role entrypoints", () => {
  it("keeps merchant and platform management out of the consumer entry", () => {
    renderMarketplace();

    expect(screen.getByRole("button", { name:"商家工作台" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"店铺商品管理" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"店铺订单管理" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台店铺审核" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台订单管理" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台商品审核" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台财务运营" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台管理中心" })).not.toBeInTheDocument();
  });

  it("gives merchants only their own product and fulfillment entries", () => {
    renderMarketplace({ store:merchantStore });

    expect(screen.getByRole("button", { name:"商家工作台" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"店铺商品管理" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"店铺订单管理" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台店铺审核" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台订单管理" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台商品审核" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台财务运营" })).not.toBeInTheDocument();
  });

  it("shows one consolidated platform center entry only when the trusted admin flag is present", async () => {
    const user = userEvent.setup();
    const { onOpenPlatformAdmin } = renderMarketplace({ canReviewStores:true });

    expect(screen.queryByRole("button", { name:"平台店铺审核" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台订单管理" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台商品审核" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name:"平台财务运营" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"平台管理中心" }));
    expect(onOpenPlatformAdmin).toHaveBeenCalledTimes(1);
  });

  it("renders the long product catalog in bounded batches", async () => {
    const user = userEvent.setup();
    const products = Array.from({ length:40 }, (_, index) => ({
      ...PRODUCTS[index % PRODUCTS.length],
      id:10_000 + index,
      title:`性能模板 ${index + 1}`,
    }));

    renderMarketplace({ products });

    const grid = screen.getByTestId("market-product-grid");
    expect(within(grid).getAllByRole("article")).toHaveLength(16);
    await user.click(screen.getByRole("button", { name:"加载更多模板，剩余 19 个" }));
    expect(within(grid).getAllByRole("article")).toHaveLength(32);
  });

  it("recovers from a market search with no matching templates", async () => {
    const user = userEvent.setup();
    renderMarketplace({ products:PRODUCTS.slice(0, 8) });

    await user.type(screen.getByPlaceholderText("搜索产品模板、风格或品牌"), "完全不存在的商品");
    expect(screen.getByText("暂时没有匹配的产品模板")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"查看全部模板" }));
    expect(screen.queryByText("暂时没有匹配的产品模板")).not.toBeInTheDocument();
  });
});
