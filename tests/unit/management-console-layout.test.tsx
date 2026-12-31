import { readFileSync } from "node:fs";
import { configure,render,screen,within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach,describe,expect,it,vi } from "vitest";

const catalog=vi.hoisted(()=>({
  createMerchantProductVariant:vi.fn(),createProduct:vi.fn(),deleteMerchantProductVariant:vi.fn(),generateMerchantProductVariants:vi.fn(),importProducts:vi.fn(),
  listMerchantPolicyOptions:vi.fn(),listMerchantProductVariants:vi.fn(),listMerchantProducts:vi.fn(),listProductCategorySchemas:vi.fn(),updateMerchantProductVariant:vi.fn(),updateMerchantProduct:vi.fn(),uploadProductImage:vi.fn(),
}));
const merchantApi=vi.hoisted(()=>({
  getManufacturingProfile:vi.fn(),getProductTemplate:vi.fn(),saveManufacturingProfile:vi.fn(),saveProductTemplate:vi.fn(),
}));
vi.mock("../../src/app/features/catalog/api",()=>catalog);
vi.mock("../../src/app/features/merchant/api",()=>merchantApi);
vi.mock("../../src/app/features/merchant/MerchantManufacturingPanel",()=>({MerchantManufacturingPanel:()=>null}));
vi.mock("../../src/app/features/merchant/MerchantInventoryCenter",()=>({MerchantInventoryCenter:()=>null}));

import { StoreProductManagerPage } from "../../src/app/components/StoreProductManagerPage";
import { ManagementPageBoundary } from "../../src/app/features/management/ManagementPageBoundary";
import { ManagementConsoleFrame } from "../../src/app/features/management/ManagementConsoleFrame";
import { MemoryRouter } from "react-router";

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
  beforeEach(()=>{for(const mock of Object.values(catalog))mock.mockReset();for(const mock of Object.values(merchantApi))mock.mockReset();
    catalog.listMerchantProducts.mockResolvedValue({items:[],next_cursor:null,has_more:false});
    catalog.listProductCategorySchemas.mockResolvedValue({items:[category],next_cursor:null,has_more:false});
    catalog.listMerchantPolicyOptions.mockResolvedValue({checked_at:"2026-09-02T01:02:03.123456Z",store_id:store.id,collection:"all",brands:[],brand_has_more:false,brand_next_cursor:null,licenses:[],license_has_more:false,license_next_cursor:null});
    merchantApi.getManufacturingProfile.mockResolvedValue(null);
    merchantApi.getProductTemplate.mockResolvedValue({product:{id:"c2000000-0000-4000-8000-000000000002",name:"定制戒指",status:"active",customizable:true},template:null,manufacturingProfile:null,manufacturingBinding:{status:"blocked",issues:[]}});
  });

  it("console list is a table with the same row actions as the in-app panel",async()=>{
    catalog.listMerchantProducts.mockResolvedValue({items:[{id:"c2000000-0000-4000-8000-000000000002",store_id:store.id,name:"表格商品",category:"平台配饰",resource_type:"product",base_price:99,status:"draft",updated_at:"2026-09-01T00:00:00.000Z"}],next_cursor:null,has_more:false});
    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)} layout="console"/>);
    const row=(await screen.findByText("表格商品")).closest("tr");
    expect(row).not.toBeNull();
    for(const name of ["编辑","规格","归档"])expect(within(row as HTMLElement).getByRole("button",{name:new RegExp(name,"u")})).toBeInTheDocument();
    expect(within(row as HTMLElement).getByRole("button",{name:"提交审核"})).toBeDisabled();
    expect(within(row as HTMLElement).getByText(/待完善：.*主图/u)).toBeInTheDocument();
    expect(screen.getByRole("columnheader",{name:"状态"})).toBeInTheDocument();
  });

  it("a live product with a change under review keeps selling, cannot be re-edited and can withdraw the change",async()=>{
    catalog.listMerchantProducts.mockResolvedValue({items:[{id:"c2000000-0000-4000-8000-000000000004",store_id:store.id,name:"在售商品",category:"平台配饰",resource_type:"product",base_price:99,status:"active",current_review_version_id:"c9000000-0000-4000-8000-000000000002",approved_review_version_id:"c9000000-0000-4000-8000-000000000001",updated_at:"2026-09-01T00:00:00.000Z"},
      {id:"c2000000-0000-4000-8000-000000000005",store_id:store.id,name:"改名被驳回",category:"平台配饰",resource_type:"product",base_price:99,status:"active",review_reason:"名称不规范",current_review_version_id:"c9000000-0000-4000-8000-000000000003",approved_review_version_id:"c9000000-0000-4000-8000-000000000003",updated_at:"2026-09-01T00:00:00.000Z"}],next_cursor:null,has_more:false});
    catalog.updateMerchantProduct.mockResolvedValue({});
    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)} layout="console"/>);
    const row=(await screen.findByText("在售商品")).closest("tr") as HTMLElement;
    expect(within(row).getByText("修改审核中")).toBeInTheDocument();expect(within(row).getByText(/原版本继续在售/u)).toBeInTheDocument();
    expect(within(row).getByRole("button",{name:/编辑/u})).toBeDisabled();
    await userEvent.setup().click(within(row).getByRole("button",{name:"撤回修改"}));
    expect(catalog.updateMerchantProduct).toHaveBeenCalledWith("c2000000-0000-4000-8000-000000000004",{status:"active"},"2026-09-01T00:00:00.000Z",expect.any(String));
    const rejected=screen.getByText("改名被驳回").closest("tr") as HTMLElement;
    expect(within(rejected).getByText("已上架")).toBeInTheDocument();expect(within(rejected).getByText("修改未通过：名称不规范")).toBeInTheDocument();
  });

  it("console form labels every field and keeps brand/IP before the submit panel",async()=>{
    await openForm("console");
    for(const label of ["商品名称 *","价格（元）*","购买方式",/^材质参数（展示用）/u,/^尺码 \/ 规格参考（展示用）/u,/^商品描述/u])expect(screen.getByLabelText(label)).toBeInTheDocument();
    const panel=screen.getByRole("region",{name:"提交商品"});
    expect(panel).toContainElement(screen.getByRole("button",{name:"提交平台审核"}));
    expect(panel).toHaveTextContent("主图");
    const brand=screen.getByRole("heading",{name:"品牌与 IP 授权"});
    expect(brand.compareDocumentPosition(panel)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button",{name:"返回商品列表"})).toBeInTheDocument();
  });

  it.each(["active", "pending_review"])("switches between basic and specs tabs on unsaved %s form without a product write", async status => {
    const item = { id: "c2000000-0000-4000-8000-000000000002", store_id: store.id, name: "定制戒指", category: category.name,
      category_id: category.id, resource_type: "product", description: "原文", base_price: 99, status };
    catalog.listMerchantProducts.mockResolvedValue({ items: [item], next_cursor: null, has_more: false });
    catalog.listMerchantProductVariants.mockResolvedValue({ items: [], next_cursor: null, has_more: false });
    const user = userEvent.setup();
    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn(async () => undefined)} layout="console" />);
    await user.click(await screen.findByRole("button", { name: "编辑" }));
    await user.type(await screen.findByLabelText(/^商品描述/u), "补充刻字位置");
    await user.click(screen.getByRole("tab", { name: /② 规格与买家选项/u }));
    await screen.findByRole("heading", { name: "销售规格与库存" });
    await user.click(screen.getByRole("tab", { name: /① 基本信息与详情/u }));
    expect(await screen.findByLabelText(/^商品描述/u)).toHaveValue("原文补充刻字位置");
    expect(catalog.updateMerchantProduct).not.toHaveBeenCalled();
    // A subsequent visit from the list must not reopen a stale editor.
    await user.click(screen.getByRole("button", { name: "返回商品列表" }));
    await user.click(await screen.findByRole("button", { name: "规格" }));
    await screen.findByRole("heading", { name: "销售规格与库存" });
    expect(screen.getByRole("button", { name: "返回商品列表" })).toBeInTheDocument();
  });

  it.each(["active", "draft"])("only allows batch photo changes before publication (%s)", async status => {
    const item = { id: "c2000000-0000-4000-8000-000000000002", store_id: store.id, name: "定制戒指", category: category.name,
      category_id: category.id, resource_type: "product", base_price: 99, status, cover_url: "https://example.test/cover.jpg" };
    const variant = { id: "v1", product_id: item.id, name: "银色", sku: "R1", image_url: null, attributes: { color: "银色" },
      price: 99, stock: 7, low_stock_threshold: 2, manufacturing_spec: { sale_paused: true }, updated_at: "2026-12-01T00:00:00.000000Z" };
    catalog.listMerchantProducts.mockResolvedValue({ items: [item], next_cursor: null, has_more: false });
    catalog.listMerchantProductVariants.mockResolvedValue({ items: [variant], next_cursor: null, has_more: false });
    const user = userEvent.setup();
    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn(async () => undefined)} layout="console" />);
    await user.click(await screen.findByRole("button", { name: "规格" }));
    const batch = await screen.findByRole("button", { name: "按颜色批量配图" });
    if (status === "active") {
      expect(batch).toBeDisabled();
      expect(screen.getByText(/在售商品更换规格图需重新审核/u)).toBeInTheDocument();
      await user.click(batch);
      expect(screen.queryByRole("region", { name: "按属性批量同步规格图" })).toBeNull();
      expect(catalog.updateMerchantProductVariant).not.toHaveBeenCalled();
      return;
    }
    const changed = { ...variant, image_url: item.cover_url };
    catalog.updateMerchantProductVariant.mockResolvedValue(changed);
    catalog.listMerchantProductVariants.mockResolvedValue({ items: [changed], next_cursor: null, has_more: false });
    await user.click(batch);
    await user.click(screen.getByRole("button", { name: "将商品图 1 同步给银色" }));
    await screen.findByText(/1\/1 已用同图/u);
    expect(catalog.updateMerchantProductVariant).toHaveBeenCalledWith(item.id, variant.id,
      expect.objectContaining({ image_url: item.cover_url, price: 99, stock: 7, manufacturing_spec: variant.manufacturing_spec }),
      variant.updated_at, expect.any(String));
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

  it("console frame groups navigation, marks the current page and offers sign-out",async()=>{
    const signOut=vi.fn();
    render(<MemoryRouter><ManagementConsoleFrame scope="store" heading="测试店" entries={[["overview","店铺看板"],["profile","店铺资料"],["products","商品 · 规格 · 素材模板"],["orders","订单与履约"]]} section="products" base="/manage/store" note="说明" onSignOut={signOut}><p>页面内容</p></ManagementConsoleFrame></MemoryRouter>);
    const nav=screen.getByRole("navigation",{name:"店铺管理导航"});
    for(const group of ["概览","经营","设置"])expect(within(nav).getByText(group)).toBeInTheDocument();
    expect(within(nav).getByRole("link",{name:"商品 · 规格 · 素材模板"})).toHaveAttribute("aria-current","page");
    expect(screen.getByRole("heading",{level:1})).toHaveTextContent("商品 · 规格 · 素材模板");
    await userEvent.setup().click(screen.getByRole("button",{name:"退出登录"}));
    expect(signOut).toHaveBeenCalledOnce();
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
