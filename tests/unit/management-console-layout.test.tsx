import { readFileSync } from "node:fs";
import { configure,render,screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach,describe,expect,it,vi } from "vitest";

const catalog=vi.hoisted(()=>({
  createMerchantProductVariant:vi.fn(),createProduct:vi.fn(),deleteMerchantProductVariant:vi.fn(),generateMerchantProductVariants:vi.fn(),importProducts:vi.fn(),
  listMerchantPolicyOptions:vi.fn(),listMerchantProductVariants:vi.fn(),listMerchantProducts:vi.fn(),listProductCategorySchemas:vi.fn(),updateMerchantProductVariant:vi.fn(),updateMerchantProduct:vi.fn(),uploadProductImage:vi.fn(),
}));
vi.mock("../../src/app/features/catalog/api",()=>catalog);
vi.mock("../../src/app/features/merchant/MerchantManufacturingPanel",()=>({MerchantManufacturingPanel:()=>null}));
vi.mock("../../src/app/features/merchant/MerchantInventoryCenter",()=>({MerchantInventoryCenter:()=>null}));

import { StoreProductManagerPage } from "../../src/app/components/StoreProductManagerPage";
import { ManagementPageBoundary } from "../../src/app/features/management/ManagementPageBoundary";

configure({asyncUtilTimeout:5000});
const store={id:"c1000000-0000-4000-8000-000000000001",name:"测试店",slug:"test-store",store_type:"merchant" as const,status:"active" as const};
const category={id:"ca000000-0000-4000-8000-000000000001",parent_id:null,name:"平台配饰",slug:"accessories",allows_products:true,status:"active" as const,sort_order:10,manufacturing_requirements:{allowed_materials:[]},attributes:[]};

async function openForm(layout?:"panel"|"console"){
  const user=userEvent.setup();
  const view=render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)} {...(layout?{layout}:{})}/>);
  await user.click(await screen.findByRole("button",{name:/新增商品/u}));
  await screen.findByRole("heading",{name:"品牌与 IP 授权"});
  return view;
}

describe("management console layout",()=>{
  beforeEach(()=>{for(const mock of Object.values(catalog))mock.mockReset();
    catalog.listMerchantProducts.mockResolvedValue({items:[],next_cursor:null,has_more:false});
    catalog.listProductCategorySchemas.mockResolvedValue({items:[category],next_cursor:null,has_more:false});
    catalog.listMerchantPolicyOptions.mockResolvedValue({checked_at:"2026-09-02T01:02:03.123456Z",store_id:store.id,collection:"all",brands:[],brand_has_more:false,brand_next_cursor:null,licenses:[],license_has_more:false,license_next_cursor:null});});

  it("console form labels every field and puts brand/IP before a sticky submit bar",async()=>{
    const {container}=await openForm("console");
    for(const label of ["商品名称 *","价格（元）*","购买方式","材质","尺寸 / 规格","商品描述"])expect(screen.getByLabelText(label)).toBeInTheDocument();
    const bar=screen.getByRole("region",{name:"提交商品"});
    expect(bar.className).toContain("sticky");
    expect(bar).toContainElement(screen.getByRole("button",{name:"提交平台审核"}));
    const brand=screen.getByRole("heading",{name:"品牌与 IP 授权"});
    expect(brand.compareDocumentPosition(bar)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The console page flows with the document instead of owning a fixed-height scroll pane.
    expect(container.querySelector("main")?.className).not.toContain("overflow-y-auto");
  });

  it("default panel layout used by the in-app marketplace is unchanged",async()=>{
    const {container}=await openForm();
    expect(screen.queryByRole("region",{name:"提交商品"})).toBeNull();
    expect(screen.queryByLabelText("价格（元）*")).toBeNull();
    const submit=screen.getByRole("button",{name:"提交平台审核"}),brand=screen.getByRole("heading",{name:"品牌与 IP 授权"});
    expect(submit.compareDocumentPosition(brand)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector("main")?.className).toContain("overflow-y-auto");
    await userEvent.setup().click(screen.getByRole("button",{name:"返回商品列表"}));
    expect(await screen.findByRole("button",{name:"返回市场"})).toBeInTheDocument();
  });

  it("page boundary keeps the console usable after a render failure and allows retry",async()=>{
    let fail=true;
    function Page(){if(fail)throw new Error("bad payload");return <p>页面已恢复</p>;}
    vi.spyOn(console,"error").mockImplementation(()=>undefined);
    render(<ManagementPageBoundary><Page/></ManagementPageBoundary>);
    expect(screen.getByRole("alert")).toHaveTextContent("此页面暂时无法显示");
    fail=false;
    await userEvent.setup().click(screen.getByRole("button",{name:"重新加载此页面"}));
    expect(screen.getByText("页面已恢复")).toBeInTheDocument();
  });

  it("only the management document restores page scrolling; the consumer shell keeps its lock",()=>{
    expect(readFileSync("management.html","utf8")).toContain('<body class="ido-management-document">');
    expect(readFileSync("index.html","utf8")).not.toContain("ido-management-document");
    expect(readFileSync("src/management.tsx","utf8")).toContain("management-document.css");
    expect(readFileSync("src/main.tsx","utf8")).not.toContain("management-document.css");
    expect(readFileSync("src/app/features/management/management-document.css","utf8")).toMatch(/body\.ido-management-document\s*\{[^}]*overflow-y:\s*auto/u);
  });
});
