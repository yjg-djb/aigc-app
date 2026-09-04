import { fireEvent,render,screen } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const { getProductCommerceDetail } = vi.hoisted(() => ({ getProductCommerceDetail:vi.fn() }));
vi.mock("../../src/app/features/catalog/api",() => ({ getProductCommerceDetail }));

import { ProductDetailPage } from "../../src/app/components/ProductDetailPage";

const productId="40000000-0000-4000-8000-000000000001";
const productDetailBase={
  product:{ id:productId,name:"星环戒指",category:"戒指",resource_type:"product" as const,base_price:199 },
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
};

function detailWithVariants(items: Array<{id:string;product_id:string;name:string;attributes:Record<string,string>;price:number;stock:number}>, nextCursor: string | null) {
  return { ...productDetailBase,variants:{ total:2,items,next_cursor:nextCursor } };
}

describe("ProductDetailPage commerce consistency", () => {
  beforeEach(() => {
    getProductCommerceDetail.mockReset();
    getProductCommerceDetail.mockResolvedValue({ ...productDetailBase,variants:{ total:0,items:[],next_cursor:null } });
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
      { variantLimit:20,reviewLimit:6 },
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

  it("renders only one bounded authoritative variant page and supports back navigation",async()=>{
    const firstVariant={ id:"50000000-0000-4000-8000-000000000001",product_id:productId,name:"12 号",attributes:{ size:"12" },price:219,stock:8 };
    const secondVariant={ id:"50000000-0000-4000-8000-000000000002",product_id:productId,name:"13 号",attributes:{ size:"13" },price:229,stock:7 };
    getProductCommerceDetail.mockResolvedValueOnce(detailWithVariants([firstVariant],"variant-cursor-1"))
      .mockResolvedValueOnce(detailWithVariants([secondVariant],null));
    render(<ProductDetailPage
      item={{ id:3,remoteId:productId,title:"星环戒指",type:"戒指",creator:"星环商店",price:"¥199",remixes:0,rating:5,reviews:1,material:"银",size:"多规格",tag:"直接购买",story:"测试商品",img:"/brand/ido-app-icon.svg",variantCount:2 }}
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
    expect(await screen.findByText("12 号")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{ name:"读取下一页商品规格" }));
    expect(await screen.findByText("13 号")).toBeInTheDocument();
    expect(screen.queryByText("12 号")).not.toBeInTheDocument();
    expect(getProductCommerceDetail).toHaveBeenLastCalledWith(productId,{ variantCursor:"variant-cursor-1",variantLimit:20,reviewLimit:6 });
    fireEvent.click(screen.getByRole("button",{ name:"返回上一页商品规格" }));
    expect(await screen.findByText("12 号")).toBeInTheDocument();
    expect(screen.queryByText("13 号")).not.toBeInTheDocument();
  });
});
