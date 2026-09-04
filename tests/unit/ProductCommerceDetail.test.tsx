import { fireEvent,render,screen } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const { getProductCommerceDetail } = vi.hoisted(() => ({ getProductCommerceDetail:vi.fn() }));
vi.mock("../../src/app/features/catalog/api",() => ({ getProductCommerceDetail }));

import { ProductDetailPage } from "../../src/app/components/ProductDetailPage";

describe("ProductDetailPage commerce consistency", () => {
  beforeEach(() => {
    getProductCommerceDetail.mockResolvedValue({
      product:{
        id:"40000000-0000-4000-8000-000000000001",name:"星环戒指",category:"戒指",
        resource_type:"product",base_price:199,product_variants:[],
      },
      commerce:{
        delivery_min_days:3,delivery_max_days:7,after_sales_summary:"质量问题可复核",
        shipping_method:"标准可追踪配送",shipping_fee:0,
        price_version:"41000000-0000-4000-8000-000000000001",
        price_updated_at:"2026-08-01T00:00:00.000Z",checked_at:"2026-08-02T00:00:00.000Z",
      },
      reviews:{
        average:5,total:1,next_cursor:null,
        items:[{ id:"60000000-0000-4000-8000-000000000001",reviewer_name:"真实用户",rating:5,body:"服务端评价",published_at:"2026-08-01T00:00:00.000Z" }],
      },
    });
  });

  it("replaces cached price, fulfillment, and reviews with the server snapshot", async () => {
    const onAddToCart=vi.fn();
    render(<ProductDetailPage
      item={{
        id:1,remoteId:"40000000-0000-4000-8000-000000000001",title:"星环戒指",type:"戒指",
        creator:"星环商店",price:"¥99",remixes:1,rating:4,reviews:99,material:"银",size:"12",
        tag:"支持定制",story:"测试商品",img:"/brand/ido-app-icon.svg",variantCount:55,
      }}
      customizable
      creationCount={1}
      source="星环商店"
      creatorImage="/brand/ido-app-icon.svg"
      onBack={vi.fn()}
      onCustomize={vi.fn()}
      onAddToCart={onAddToCart}
      onCheckout={vi.fn()}
      savedIds={new Set()}
      onToggleSave={vi.fn()}
    />);
    expect(await screen.findByText("实时信息已核验")).toBeInTheDocument();
    expect(screen.getByText("¥199")).toBeInTheDocument();
    expect(screen.getByText("服务端评价")).toBeInTheDocument();
    expect(screen.getByText("3–7 天")).toBeInTheDocument();
    expect(getProductCommerceDetail).toHaveBeenCalledWith(
      "40000000-0000-4000-8000-000000000001",
      { reviewLimit:6 },
    );
    fireEvent.click(screen.getByRole("button",{ name:"加入购物车" }));
    expect(onAddToCart).toHaveBeenCalledWith(expect.objectContaining({ variantCount:0,variants:[] }));
  });

  it("blocks list-derived cart and checkout actions until detail authority is ready",()=>{
    getProductCommerceDetail.mockReturnValue(new Promise(()=>undefined));
    render(<ProductDetailPage
      item={{
        id:2,remoteId:"40000000-0000-4000-8000-000000000002",title:"多规格戒指",type:"戒指",
        creator:"星环商店",price:"¥199",remixes:0,rating:5,reviews:0,material:"银",size:"多规格",
        tag:"直接购买",story:"测试商品",img:"/brand/ido-app-icon.svg",variantCount:55,
      }}
      customizable={false}
      creationCount={0}
      source="星环商店"
      creatorImage="/brand/ido-app-icon.svg"
      onBack={vi.fn()}
      onCustomize={vi.fn()}
      onAddToCart={vi.fn()}
      onCheckout={vi.fn()}
      savedIds={new Set()}
      onToggleSave={vi.fn()}
    />);
    expect(screen.getByRole("button",{ name:"加入购物车" })).toBeDisabled();
    expect(screen.getByRole("button",{ name:"核验中" })).toBeDisabled();
  });
});
