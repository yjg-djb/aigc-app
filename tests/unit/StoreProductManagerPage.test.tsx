import { render,screen,waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach,describe,expect,it,vi } from "vitest";

const catalog=vi.hoisted(()=>({
  createMerchantProductVariant:vi.fn(),createProduct:vi.fn(),deleteMerchantProductVariant:vi.fn(),generateMerchantProductVariants:vi.fn(),importProducts:vi.fn(),
  listMerchantProductVariants:vi.fn(),listMerchantProducts:vi.fn(),updateMerchantProductVariant:vi.fn(),updateMerchantProduct:vi.fn(),uploadProductImage:vi.fn(),
}));
vi.mock("../../src/app/features/catalog/api",()=>catalog);
vi.mock("../../src/app/features/merchant/MerchantManufacturingPanel",()=>({MerchantManufacturingPanel:()=>null}));
vi.mock("../../src/app/features/merchant/MerchantInventoryCenter",()=>({MerchantInventoryCenter:()=>null}));

import { StoreProductManagerPage } from "../../src/app/components/StoreProductManagerPage";

function product(id:string,name:string){return{id,store_id:"c1000000-0000-4000-8000-000000000001",name,category:"配饰",resource_type:"product" as const,base_price:99,status:"draft" as const,updated_at:"2026-09-01T00:00:00.000Z"};}

describe("StoreProductManagerPage merchant product pagination",()=>{
  beforeEach(()=>{for(const mock of Object.values(catalog))mock.mockReset();catalog.listMerchantProductVariants.mockResolvedValue([]);});

  it("keeps continuation failures visible and retries with cross-page deduplication",async()=>{
    const first=product("c2000000-0000-4000-8000-000000000002","第一页商品"),second=product("c3000000-0000-4000-8000-000000000003","第二页商品");
    catalog.listMerchantProducts.mockResolvedValueOnce({items:[first],next_cursor:"cursor-one",has_more:true}).mockRejectedValueOnce(new Error("续页暂时失败，Trace ID: trace-page")).mockResolvedValueOnce({items:[first,second],next_cursor:null,has_more:false});
    const user=userEvent.setup();render(<StoreProductManagerPage store={{id:"c1000000-0000-4000-8000-000000000001",name:"测试店",slug:"test-store",store_type:"merchant",status:"active"}} onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)} />);
    expect(await screen.findByText("第一页商品")).toBeInTheDocument();expect(catalog.listMerchantProducts).toHaveBeenNthCalledWith(1,{status:"all",cursor:undefined,limit:20});expect(screen.getByText("已加载 1 件商品，可继续加载")).toHaveAttribute("aria-live","polite");
    await user.click(screen.getByRole("button",{name:"加载更多商品"}));expect(await screen.findByRole("alert")).toHaveTextContent("Trace ID: trace-page");
    await user.click(screen.getByRole("button",{name:"重试加载下一页"}));expect(await screen.findByText("第二页商品")).toBeInTheDocument();expect(screen.getAllByText("第一页商品")).toHaveLength(1);expect(screen.getByText("已加载全部 2 件商品")).toBeInTheDocument();
    await waitFor(()=>expect(catalog.listMerchantProducts).toHaveBeenNthCalledWith(3,{status:"all",cursor:"cursor-one",limit:20}));
  });
});
