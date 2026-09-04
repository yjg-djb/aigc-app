import { fireEvent,render,screen } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const { getProductCommerceDetail } = vi.hoisted(() => ({ getProductCommerceDetail:vi.fn() }));
vi.mock("../../src/app/features/catalog/api",() => ({ getProductCommerceDetail }));

import { ProductDetailPage } from "../../src/app/components/ProductDetailPage";

const productId="40000000-0000-4000-8000-000000000001";
const firstVariant={ id:"50000000-0000-4000-8000-000000000001",product_id:productId,name:"12 号",attributes:{ size:"12" },price:219,stock:8 };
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
  return { ...productDetailBase,variants:{ total:21,items,next_cursor:nextCursor } };
}

function productReview(index:number){
  return{
    id:`60000000-0000-4000-8000-${String(index).padStart(12,"0")}`,
    reviewer_name:`真实用户 ${index}`,rating:5,body:`服务端评价 ${index}`,
    published_at:`2026-08-${String(index).padStart(2,"0")}T00:00:00.000Z`,
  };
}

function detailWithReviewPage(
  items:ReturnType<typeof productReview>[],nextCursor:string|null,
  overrides:{average?:number;variant?:typeof firstVariant}={},
){
  return{
    ...productDetailBase,
    variants:{ total:1,items:[overrides.variant??firstVariant],next_cursor:null },
    reviews:{ average:overrides.average??5,total:7,items,next_cursor:nextCursor },
  };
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

  it("blocks list-derived cart and checkout actions until detail authority is ready",async()=>{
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
    expect(await screen.findByText("正在核验真实评价")).toBeInTheDocument();
    expect(screen.getByRole("button",{ name:"加入购物车" })).toBeDisabled();
    expect(screen.getByRole("button",{ name:"核验中" })).toBeDisabled();
  });

  it("renders only one bounded authoritative variant page and supports back navigation",async()=>{
    const firstPage=[firstVariant,...Array.from({length:19},(_,index)=>({
      ...firstVariant,
      id:`50000000-0000-4000-8000-${String(index+2).padStart(12,"0")}`,
      name:`规格 ${index+2}`,
    }))];
    const secondVariant={ id:"50000000-0000-4000-8000-000000000021",product_id:productId,name:"尾页规格",attributes:{ size:"尾页" },price:229,stock:7 };
    getProductCommerceDetail.mockResolvedValueOnce(detailWithVariants(firstPage,"variant-cursor-1"))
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
    expect(await screen.findByText("尾页规格")).toBeInTheDocument();
    expect(screen.queryByText("12 号")).not.toBeInTheDocument();
    expect(getProductCommerceDetail).toHaveBeenLastCalledWith(productId,{ variantCursor:"variant-cursor-1",variantLimit:20,reviewLimit:6 });
    fireEvent.click(screen.getByRole("button",{ name:"返回上一页商品规格" }));
    expect(await screen.findByText("12 号")).toBeInTheDocument();
    expect(screen.queryByText("尾页规格")).not.toBeInTheDocument();
  });

  it("renders one bounded review page and preserves the selected variant while paging back",async()=>{
    const firstPage=Array.from({length:6},(_,index)=>productReview(index+1));
    const lastReview=productReview(7);
    const unrelatedResponseVariant={...firstVariant,id:"50000000-0000-4000-8000-000000000099",name:"99 号"};
    getProductCommerceDetail.mockResolvedValueOnce(detailWithReviewPage(firstPage,"review-cursor-1"))
      .mockResolvedValueOnce(detailWithReviewPage([lastReview],null,{variant:unrelatedResponseVariant}));
    render(<ProductDetailPage
      item={{ id:4,remoteId:productId,title:"星环戒指",type:"戒指",creator:"星环商店",price:"¥199",remixes:0,rating:5,reviews:7,material:"银",size:"多规格",tag:"直接购买",story:"测试商品",img:"/brand/ido-app-icon.svg",variantCount:1 }}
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
    expect(await screen.findByText("服务端评价 1")).toBeInTheDocument();
    expect(screen.getByText("12 号")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"读取下一页商品评价"}));
    expect(await screen.findByText("服务端评价 7")).toBeInTheDocument();
    expect(screen.queryByText("服务端评价 1")).not.toBeInTheDocument();
    expect(screen.getByText("12 号")).toBeInTheDocument();
    expect(screen.queryByText("99 号")).not.toBeInTheDocument();
    expect(getProductCommerceDetail).toHaveBeenLastCalledWith(productId,{
      variantLimit:20,reviewCursor:"review-cursor-1",reviewLimit:6,
    });
    fireEvent.click(screen.getByRole("button",{name:"返回上一页商品评价"}));
    expect(await screen.findByText("服务端评价 1")).toBeInTheDocument();
    expect(screen.queryByText("服务端评价 7")).not.toBeInTheDocument();
  });

  it("rejects review authority drift and retries the same cursor",async()=>{
    const firstPage=Array.from({length:6},(_,index)=>productReview(index+1));
    const lastReview=productReview(7);
    getProductCommerceDetail.mockResolvedValueOnce(detailWithReviewPage(firstPage,"review-cursor-1"))
      .mockResolvedValueOnce(detailWithReviewPage([lastReview],null,{average:4.9}))
      .mockResolvedValueOnce(detailWithReviewPage([lastReview],null));
    render(<ProductDetailPage
      item={{ id:5,remoteId:productId,title:"星环戒指",type:"戒指",creator:"星环商店",price:"¥199",remixes:0,rating:5,reviews:7,material:"银",size:"多规格",tag:"直接购买",story:"测试商品",img:"/brand/ido-app-icon.svg",variantCount:1 }}
      customizable={false} creationCount={0} source="星环商店" creatorImage="/brand/ido-app-icon.svg"
      onBack={vi.fn()} onCustomize={vi.fn()} onAddToCart={vi.fn()} onCheckout={vi.fn()}
      savedIds={new Set()} onToggleSave={vi.fn()}
    />);
    expect(await screen.findByText("服务端评价 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"读取下一页商品评价"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("商品评价权威范围已变化");
    fireEvent.click(screen.getByRole("button",{name:"重试当前商品评价页"}));
    expect(await screen.findByText("服务端评价 7")).toBeInTheDocument();
    expect(getProductCommerceDetail).toHaveBeenNthCalledWith(2,productId,{variantLimit:20,reviewCursor:"review-cursor-1",reviewLimit:6});
    expect(getProductCommerceDetail).toHaveBeenNthCalledWith(3,productId,{variantLimit:20,reviewCursor:"review-cursor-1",reviewLimit:6});
  });

  it("rejects duplicate reviews across pages without replacing the current viewport",async()=>{
    const firstPage=Array.from({length:6},(_,index)=>productReview(index+1));
    getProductCommerceDetail.mockResolvedValueOnce(detailWithReviewPage(firstPage,"review-cursor-1"))
      .mockResolvedValueOnce(detailWithReviewPage([firstPage[0]!],null));
    render(<ProductDetailPage
      item={{ id:6,remoteId:productId,title:"星环戒指",type:"戒指",creator:"星环商店",price:"¥199",remixes:0,rating:5,reviews:7,material:"银",size:"多规格",tag:"直接购买",story:"测试商品",img:"/brand/ido-app-icon.svg",variantCount:1 }}
      customizable={false} creationCount={0} source="星环商店" creatorImage="/brand/ido-app-icon.svg"
      onBack={vi.fn()} onCustomize={vi.fn()} onAddToCart={vi.fn()} onCheckout={vi.fn()}
      savedIds={new Set()} onToggleSave={vi.fn()}
    />);
    expect(await screen.findByText("服务端评价 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"读取下一页商品评价"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("商品评价续页包含重复记录");
    expect(screen.getByText("服务端评价 1")).toBeInTheDocument();
    expect(screen.getAllByText(/服务端评价 [1-6]/u)).toHaveLength(6);
  });
});
