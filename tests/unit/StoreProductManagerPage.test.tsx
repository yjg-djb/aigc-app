import { render,screen,waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach,describe,expect,it,vi } from "vitest";

const catalog=vi.hoisted(()=>({
  createMerchantProductVariant:vi.fn(),createProduct:vi.fn(),deleteMerchantProductVariant:vi.fn(),generateMerchantProductVariants:vi.fn(),importProducts:vi.fn(),
  listMerchantPolicyOptions:vi.fn(),listMerchantProductVariants:vi.fn(),listMerchantProducts:vi.fn(),updateMerchantProductVariant:vi.fn(),updateMerchantProduct:vi.fn(),uploadProductImage:vi.fn(),
}));
vi.mock("../../src/app/features/catalog/api",()=>catalog);
vi.mock("../../src/app/features/merchant/MerchantManufacturingPanel",()=>({MerchantManufacturingPanel:()=>null}));
vi.mock("../../src/app/features/merchant/MerchantInventoryCenter",()=>({MerchantInventoryCenter:()=>null}));

import { StoreProductManagerPage } from "../../src/app/components/StoreProductManagerPage";

function product(id:string,name:string){return{id,store_id:"c1000000-0000-4000-8000-000000000001",name,category:"配饰",resource_type:"product" as const,base_price:99,status:"draft" as const,updated_at:"2026-09-01T00:00:00.000Z"};}

describe("StoreProductManagerPage merchant product pagination",()=>{
  beforeEach(()=>{for(const mock of Object.values(catalog))mock.mockReset();catalog.listMerchantProductVariants.mockResolvedValue([]);catalog.listMerchantProducts.mockResolvedValue({items:[],next_cursor:null,has_more:false});});

  it("keeps continuation failures visible and retries with cross-page deduplication",async()=>{
    const first=product("c2000000-0000-4000-8000-000000000002","第一页商品"),second=product("c3000000-0000-4000-8000-000000000003","第二页商品");
    catalog.listMerchantProducts.mockResolvedValueOnce({items:[first],next_cursor:"cursor-one",has_more:true}).mockRejectedValueOnce(new Error("续页暂时失败，Trace ID: trace-page")).mockResolvedValueOnce({items:[first,second],next_cursor:null,has_more:false});
    const user=userEvent.setup();render(<StoreProductManagerPage store={{id:"c1000000-0000-4000-8000-000000000001",name:"测试店",slug:"test-store",store_type:"merchant",status:"active"}} onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)} />);
    expect(await screen.findByText("第一页商品")).toBeInTheDocument();expect(catalog.listMerchantProducts).toHaveBeenNthCalledWith(1,{status:"all",cursor:undefined,limit:20});expect(screen.getByText("已加载 1 件商品，可继续加载")).toHaveAttribute("aria-live","polite");
    await user.click(screen.getByRole("button",{name:"加载更多商品"}));expect(await screen.findByRole("alert")).toHaveTextContent("Trace ID: trace-page");
    await user.click(screen.getByRole("button",{name:"重试加载下一页"}));expect(await screen.findByText("第二页商品")).toBeInTheDocument();expect(screen.getAllByText("第一页商品")).toHaveLength(1);expect(screen.getByText("已加载全部 2 件商品")).toBeInTheDocument();
    await waitFor(()=>expect(catalog.listMerchantProducts).toHaveBeenNthCalledWith(3,{status:"all",cursor:"cursor-one",limit:20}));
  });

  it("loads independent brand pages with visible retry and cross-page deduplication",async()=>{
    const storeId="c1000000-0000-4000-8000-000000000001",first={id:"b1000000-0000-4000-8000-000000000001",resource_type:"brand",version:1,name:"第一品牌",logo_url:null,owner_entity_name:"测试店",relationship:"owned"};
    catalog.listMerchantPolicyOptions.mockResolvedValueOnce({checked_at:"2026-09-02T01:02:03.123456Z",store_id:storeId,collection:"all",brands:[first],brand_has_more:true,brand_next_cursor:"brand-cursor",licenses:[],license_has_more:false,license_next_cursor:null}).mockRejectedValueOnce(new Error("品牌续页失败，Trace ID：policy-page")).mockResolvedValueOnce({checked_at:"2026-09-02T01:02:03.123456Z",store_id:storeId,collection:"brands",brands:[first,{...first,id:"b2000000-0000-4000-8000-000000000002",name:"第二品牌"}],brand_has_more:false,brand_next_cursor:null,licenses:[],license_has_more:false,license_next_cursor:null});
    const user=userEvent.setup();render(<StoreProductManagerPage store={{id:storeId,name:"测试店",slug:"test-store",store_type:"merchant",status:"active"}} onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)} />);
    await user.click(await screen.findByRole("button",{name:"新增商品"}));await user.click(await screen.findByRole("radio",{name:"自有品牌"}));expect(await screen.findByRole("option",{name:/第一品牌/})).toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:"加载更多自有品牌"}));expect(await screen.findByText(/品牌续页失败/)).toHaveTextContent("policy-page");await user.click(screen.getByRole("button",{name:"重试加载更多自有品牌"}));
    expect(await screen.findByRole("option",{name:/第二品牌/})).toBeInTheDocument();expect(screen.getAllByRole("option",{name:/第一品牌/})).toHaveLength(1);expect(catalog.listMerchantPolicyOptions).toHaveBeenNthCalledWith(3,{storeId,collection:"brands",brandCursor:"brand-cursor",checkedAt:"2026-09-02T01:02:03.123456Z",limit:20});
  });

  it("disables ineligible licenses and reuses the same create intent after an explicit failure",async()=>{
    const storeId="c1000000-0000-4000-8000-000000000001",brandId="b1000000-0000-4000-8000-000000000001",valid={id:"d1000000-0000-4000-8000-000000000001",resource_type:"ip_license",version:1,brand_id:brandId,ip_name:"星际 IP",license_reference:"LIC-1",territories:["CN"],channels:["marketplace"],category_ids:[],starts_at:"2026-01-01T00:00:00.000Z",expires_at:"2027-01-01T00:00:00.000Z",linked_brand:{id:brandId,version:1,name:"星际品牌",logo_url:null}},offline={...valid,id:"d2000000-0000-4000-8000-000000000002",ip_name:"线下限定",channels:["offline"]};
    catalog.listMerchantPolicyOptions.mockResolvedValue({checked_at:"2026-09-02T01:02:03.123456Z",store_id:storeId,collection:"all",brands:[],brand_has_more:false,brand_next_cursor:null,licenses:[valid,offline],license_has_more:false,license_next_cursor:null});catalog.createProduct.mockRejectedValueOnce(new Error("写入结果未知，Trace ID：write-1")).mockResolvedValueOnce({id:"product-1"});
    const user=userEvent.setup(),onChanged=vi.fn(async()=>undefined);render(<StoreProductManagerPage store={{id:storeId,name:"测试店",slug:"test-store",store_type:"merchant",status:"active"}} onBack={vi.fn()} onChanged={onChanged} />);
    await user.click(await screen.findByRole("button",{name:"新增商品"}));await user.click(await screen.findByRole("radio",{name:"IP 授权"}));const offlineOption=await screen.findByRole("option",{name:/线下限定/});expect(offlineOption).toBeDisabled();await user.selectOptions(screen.getByLabelText("当前有效 IP 授权"),valid.id);
    await user.type(screen.getByPlaceholderText("商品名称 *"),"授权商品");await user.type(screen.getByPlaceholderText("价格 *"),"99");await user.type(screen.getByPlaceholderText("也可以粘贴已有图片 URL"),"https://example.test/p.webp");
    const submit=screen.getByRole("button",{name:"提交平台审核"});await user.click(submit);expect(await screen.findByText(/写入结果未知/)).toBeInTheDocument();await user.click(submit);await waitFor(()=>expect(catalog.createProduct).toHaveBeenCalledTimes(2));
    const firstKey=catalog.createProduct.mock.calls[0][1],retryKey=catalog.createProduct.mock.calls[1][1];expect(firstKey).toMatch(/^[0-9a-f-]{36}$/u);expect(retryKey).toBe(firstKey);expect(catalog.createProduct.mock.calls[1][0]).toMatchObject({brand_id:brandId,ip_license_id:valid.id,status:"pending_review"});expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("retains the exact write intent until the authoritative product reread succeeds",async()=>{
    const storeId="c1000000-0000-4000-8000-000000000001";catalog.listMerchantProducts.mockResolvedValueOnce({items:[],next_cursor:null,has_more:false}).mockRejectedValueOnce(new Error("权威重读失败，Trace ID：read-1")).mockResolvedValueOnce({items:[product("c9000000-0000-4000-8000-000000000009","无品牌商品")],next_cursor:null,has_more:false});catalog.listMerchantPolicyOptions.mockResolvedValue({checked_at:"2026-09-02T01:02:03.123456Z",store_id:storeId,collection:"all",brands:[],brand_has_more:false,brand_next_cursor:null,licenses:[],license_has_more:false,license_next_cursor:null});catalog.createProduct.mockResolvedValue({id:"c9000000-0000-4000-8000-000000000009"});
    const user=userEvent.setup(),onChanged=vi.fn(async()=>undefined);render(<StoreProductManagerPage store={{id:storeId,name:"测试店",slug:"test-store",store_type:"merchant",status:"active"}} onBack={vi.fn()} onChanged={onChanged} />);await user.click(await screen.findByRole("button",{name:"新增商品"}));await user.type(screen.getByPlaceholderText("商品名称 *"),"无品牌商品");await user.type(screen.getByPlaceholderText("价格 *"),"88");await user.type(screen.getByPlaceholderText("也可以粘贴已有图片 URL"),"https://example.test/no-brand.webp");
    const submit=screen.getByRole("button",{name:"提交平台审核"});await user.click(submit);expect(await screen.findByText(/权威商品列表重读失败/)).toHaveTextContent("Trace ID：read-1");await user.click(submit);await waitFor(()=>expect(catalog.createProduct).toHaveBeenCalledTimes(2));expect(catalog.createProduct.mock.calls[1][1]).toBe(catalog.createProduct.mock.calls[0][1]);expect(onChanged).toHaveBeenCalledTimes(1);
  });
});
