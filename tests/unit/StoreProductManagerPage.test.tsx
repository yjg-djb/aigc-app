import { configure,render,screen,waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach,describe,expect,it,vi } from "vitest";

const catalog=vi.hoisted(()=>({
  createMerchantProductVariant:vi.fn(),createProduct:vi.fn(),deleteMerchantProductVariant:vi.fn(),generateMerchantProductVariants:vi.fn(),importProducts:vi.fn(),
  listMerchantPolicyOptions:vi.fn(),listMerchantProductVariants:vi.fn(),listMerchantProducts:vi.fn(),listProductCategorySchemas:vi.fn(),updateMerchantProductVariant:vi.fn(),updateMerchantProduct:vi.fn(),uploadProductImage:vi.fn(),
}));
vi.mock("../../src/app/features/catalog/api",()=>catalog);
vi.mock("../../src/app/features/merchant/MerchantManufacturingPanel",()=>({MerchantManufacturingPanel:()=>null}));
vi.mock("../../src/app/features/merchant/MerchantInventoryCenter",()=>({MerchantInventoryCenter:()=>null}));

import { normalizeProductMutation,type MerchantProduct } from "../../server/context/product-governance";
import { priceDesignerSelection } from "../../server/context/designer-purchase-price";

import { StoreProductManagerPage } from "../../src/app/components/StoreProductManagerPage";

configure({asyncUtilTimeout:5000});

function product(id:string,name:string){return{id,store_id:"c1000000-0000-4000-8000-000000000001",name,category:"配饰",resource_type:"product" as const,base_price:99,status:"draft" as const,updated_at:"2026-09-01T00:00:00.000Z"};}
function variant(id:string,name:string){return{id,product_id:"c2000000-0000-4000-8000-000000000002",name,sku:null,barcode:null,image_url:null,attributes:{},price:99,price_version:"c5000000-0000-4000-8000-000000000005",price_updated_at:"2026-09-02T00:00:00.123456Z",stock:2,low_stock_threshold:5,weight_grams:null,manufacturing_spec:{},created_at:"2026-09-02T00:00:00.123456Z",updated_at:"2026-09-02T00:00:00.123456Z"};}
const category={id:"ca000000-0000-4000-8000-000000000001",parent_id:null,name:"平台配饰",slug:"accessories",allows_products:true,status:"active" as const,sort_order:10,manufacturing_requirements:{allowed_materials:[],allowed_processes:[],required_limitations:[],required_quality_checks:[]},attributes:[]};

describe("StoreProductManagerPage merchant product pagination",()=>{
  beforeEach(()=>{for(const mock of Object.values(catalog))mock.mockReset();catalog.listMerchantProductVariants.mockResolvedValue({items:[],next_cursor:null,has_more:false});catalog.listMerchantProducts.mockResolvedValue({items:[],next_cursor:null,has_more:false});catalog.listProductCategorySchemas.mockResolvedValue({items:[category],next_cursor:null,has_more:false});catalog.listMerchantPolicyOptions.mockResolvedValue({checked_at:"2026-09-02T01:02:03.123456Z",store_id:"c1000000-0000-4000-8000-000000000001",collection:"all",brands:[],brand_has_more:false,brand_next_cursor:null,licenses:[],license_has_more:false,license_next_cursor:null});});

  it.each([
    ["draft", "included"], ["pending_review", "included"],
    ["draft", "fixed"], ["pending_review", "fixed"],
    ["draft", "disabled"], ["pending_review", "disabled"],
  ] as const)("preserves server-owned customization and price rules when saving %s with %s rules", async (status, mode) => {
    const rules = { version: 1, mode, fee_minor: mode === "fixed" ? 2500 : 0, scope: "仅限已审核图案定制" };
    const schema = { commerce_rules: rules, printable_regions: ["front"], manufacturing: { process: "engraving" } };
    const current: MerchantProduct = {
      ...product("c2000000-0000-4000-8000-000000000002", "保留规则商品"), sku: null,
      category_id: category.id, brand_id: null, ip_license_id: null, catalog_attributes: {},
      description: "已配置定制规则", cover_url: "https://example.test/rule.webp", gallery: [], currency: "CNY",
      delivery_min_days: 7, delivery_max_days: 14, after_sales_summary: "质量问题售后", shipping_method: "快递", shipping_fee: 5,
      price_version: "c5000000-0000-4000-8000-000000000005", price_updated_at: "2026-09-01T00:00:00.000Z",
      customizable: true, customization_schema: schema, metadata: {}, submitted_at: null, reviewed_at: null,
      reviewed_by: null, review_reason: null, current_review_version_id: null, approved_review_version_id: null,
      created_at: "2026-09-01T00:00:00.000Z",
    };
    catalog.listMerchantProducts.mockResolvedValue({ items: [current], next_cursor: null, has_more: false });
    catalog.updateMerchantProduct.mockImplementation(async (_id: string, patch: Record<string, unknown>, expected: string, key: string) => {
      // Exercise the actual server patch normalizer, not a fake preserve fallback.
      const saved = normalizeProductMutation({ ...patch, expected_updated_at: expected, idempotency_key: key }, current);
      expect(saved.payload.customization_schema).toEqual(schema);
      expect(saved.expected_updated_at).toBe(current.updated_at);
      if (mode === "disabled") {
        expect(() => priceDesignerSelection({ rules: (saved.payload.customization_schema as typeof schema).commerce_rules,
          basePrice: "99", shippingFee: "5", currency: "CNY", quantity: 1 })).toThrow();
      } else {
        expect(priceDesignerSelection({ rules: (saved.payload.customization_schema as typeof schema).commerce_rules,
          basePrice: "99", shippingFee: "5", currency: "CNY", quantity: 1 }).totalMinor).toBe(mode === "fixed" ? 12900 : 10400);
      }
      return { ...current, ...saved.payload };
    });
    const user = userEvent.setup();
    render(<StoreProductManagerPage store={{ id: current.store_id, name: "测试店", slug: "test-store", store_type: "merchant", status: "active" }} onBack={vi.fn()} onChanged={vi.fn(async () => undefined)} />);
    await user.click(await screen.findByRole("button", { name: "编辑" }));
    await user.selectOptions(await screen.findByLabelText("平台商品分类 *"), category.id);
    await user.clear(screen.getByPlaceholderText("商品名称 *"));
    await user.type(screen.getByPlaceholderText("商品名称 *"), "改名后保留规则");
    await user.click(screen.getByRole("button", { name: status === "draft" ? "保存草稿" : "提交平台审核" }));
    await waitFor(() => expect(catalog.updateMerchantProduct).toHaveBeenCalledOnce());
    expect(catalog.updateMerchantProduct.mock.calls[0][1]).not.toHaveProperty("customization_schema");
    expect(catalog.updateMerchantProduct.mock.calls[0][1]).toMatchObject({ name: "改名后保留规则", status });
    expect(await screen.findByText(status === "draft" ? "商品草稿已保存" : "商品已提交平台审核")).toBeInTheDocument();
    expect(current.customization_schema).toEqual(schema);
  });

  it("keeps the same update intent and omits untouched rules when retrying an unknown result", async () => {
    const current = { ...product("c2000000-0000-4000-8000-000000000002", "重试保留规则"),
      customization_schema: { commerce_rules: { version: 1, mode: "fixed", fee_minor: 3000, scope: "刻字" } } };
    catalog.listMerchantProducts.mockResolvedValue({ items: [current], next_cursor: null, has_more: false });
    catalog.updateMerchantProduct.mockRejectedValueOnce(new Error("结果未知，请重试原操作")).mockResolvedValueOnce(current);
    const user = userEvent.setup();
    render(<StoreProductManagerPage store={{ id: current.store_id, name: "测试店", slug: "test-store", store_type: "merchant", status: "active" }} onBack={vi.fn()} onChanged={vi.fn(async () => undefined)} />);
    await user.click(await screen.findByRole("button", { name: "编辑" }));
    await user.click(screen.getByRole("button", { name: "保存草稿" }));
    expect(await screen.findByText("结果未知，请重试原操作")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "保存草稿" }));
    expect(await screen.findByText("商品草稿已保存")).toBeInTheDocument();
    expect(catalog.updateMerchantProduct).toHaveBeenCalledTimes(2);
    expect(catalog.updateMerchantProduct.mock.calls[1]).toEqual(catalog.updateMerchantProduct.mock.calls[0]);
    expect(catalog.updateMerchantProduct.mock.calls[1][1]).not.toHaveProperty("customization_schema");
  });

  it.each(["included", "fixed", "disabled"] as const)("saves an explicit %s rule from the merchant form without dropping sibling settings", async mode => {
    const current = { ...product("c2000000-0000-4000-8000-000000000002", "商家计价商品"), customization_schema: { printable_regions: ["front"] } };
    catalog.listMerchantProducts.mockResolvedValue({ items: [current], next_cursor: null, has_more: false });
    catalog.updateMerchantProduct.mockResolvedValue(current);
    const user = userEvent.setup();
    render(<StoreProductManagerPage store={{ id: current.store_id, name: "测试店", slug: "test", store_type: "merchant", status: "active" }} onBack={vi.fn()} onChanged={vi.fn(async () => undefined)} />);
    await user.click(await screen.findByRole("button", { name: "编辑" }));
    expect(screen.getByLabelText("定制购买方式")).toHaveValue("unconfigured");
    await user.selectOptions(screen.getByLabelText("定制购买方式"), mode);
    if (mode === "fixed") await user.type(screen.getByLabelText("每件定制费（元）"), "29");
    await user.type(screen.getByLabelText(mode === "disabled" ? "暂停说明（选填）" : "定制范围（必填）"), "正面刻字");
    await user.click(screen.getByRole("button", { name: "保存草稿" }));
    expect(await screen.findByText("商品草稿已保存")).toBeInTheDocument();
    expect(catalog.updateMerchantProduct.mock.calls[0][1]).toMatchObject({ customization_schema: { printable_regions: ["front"], commerce_rules: { version: 1, mode, fee_minor: mode === "fixed" ? 2900 : 0, scope: "正面刻字" } } });
    expect(catalog.updateMerchantProduct.mock.calls[0][2]).toBe(current.updated_at);
  });

  it("shows invalid fee inline, keeps inputs on failure, and retries the identical pricing intent", async () => {
    const current = product("c2000000-0000-4000-8000-000000000002", "失败保留计价");
    catalog.listMerchantProducts.mockResolvedValue({ items: [current], next_cursor: null, has_more: false });
    catalog.updateMerchantProduct.mockRejectedValueOnce(new Error("规则保存结果未知")).mockResolvedValueOnce(current);
    const user = userEvent.setup();
    render(<StoreProductManagerPage store={{ id: current.store_id, name: "测试店", slug: "test", store_type: "merchant", status: "active" }} onBack={vi.fn()} onChanged={vi.fn(async () => undefined)} />);
    await user.click(await screen.findByRole("button", { name: "编辑" }));
    await user.selectOptions(screen.getByLabelText("定制购买方式"), "fixed");
    const fee = screen.getByLabelText("每件定制费（元）");
    await user.type(fee, "0.5");
    expect(fee).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("1 至 9999 的整数元");
    expect(screen.getByRole("button", { name: "保存草稿" })).toBeDisabled();
    expect(catalog.updateMerchantProduct).not.toHaveBeenCalled();
    await user.clear(fee); await user.type(fee, "29");
    await user.type(screen.getByLabelText("定制范围（必填）"), "正面刻字");
    await user.click(screen.getByRole("button", { name: "保存草稿" }));
    expect(await screen.findByText("规则保存结果未知")).toBeInTheDocument();
    expect(fee).toHaveValue("29");
    await user.click(screen.getByRole("button", { name: "保存草稿" }));
    expect(await screen.findByText("商品草稿已保存")).toBeInTheDocument();
    expect(catalog.updateMerchantProduct.mock.calls[1]).toEqual(catalog.updateMerchantProduct.mock.calls[0]);
  });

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

  it("keeps category continuation failure visible and deduplicates the authoritative retry",async()=>{
    const second={...category,id:"ca000000-0000-4000-8000-000000000002",name:"平台戒指",slug:"rings"};catalog.listProductCategorySchemas.mockResolvedValueOnce({items:[category],next_cursor:"category-cursor",has_more:true}).mockRejectedValueOnce(new Error("分类续页失败，Trace ID：category-page")).mockResolvedValueOnce({items:[category,second],next_cursor:null,has_more:false});
    const user=userEvent.setup();render(<StoreProductManagerPage store={{id:"c1000000-0000-4000-8000-000000000001",name:"测试店",slug:"test-store",store_type:"merchant",status:"active"}} onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)} />);await user.click(await screen.findByRole("button",{name:"新增商品"}));expect(await screen.findByRole("option",{name:"平台配饰"})).toBeInTheDocument();await user.click(screen.getByRole("button",{name:"加载更多平台分类"}));expect(await screen.findByRole("alert")).toHaveTextContent("category-page");await user.click(screen.getByRole("button",{name:"重试加载更多分类"}));expect(await screen.findByRole("option",{name:"平台戒指"})).toBeInTheDocument();expect(screen.getAllByRole("option",{name:"平台配饰"})).toHaveLength(1);expect(catalog.listProductCategorySchemas).toHaveBeenNthCalledWith(3,{cursor:"category-cursor",limit:20});
  });

  it("disables ineligible licenses and reuses the same create intent after an explicit failure",async()=>{
    const storeId="c1000000-0000-4000-8000-000000000001",brandId="b1000000-0000-4000-8000-000000000001",valid={id:"d1000000-0000-4000-8000-000000000001",resource_type:"ip_license",version:1,brand_id:brandId,ip_name:"星际 IP",license_reference:"LIC-1",territories:["CN"],channels:["marketplace"],category_ids:[],starts_at:"2026-01-01T00:00:00.000Z",expires_at:"2027-01-01T00:00:00.000Z",linked_brand:{id:brandId,version:1,name:"星际品牌",logo_url:null}},offline={...valid,id:"d2000000-0000-4000-8000-000000000002",ip_name:"线下限定",channels:["offline"]};
    catalog.listMerchantPolicyOptions.mockResolvedValue({checked_at:"2026-09-02T01:02:03.123456Z",store_id:storeId,collection:"all",brands:[],brand_has_more:false,brand_next_cursor:null,licenses:[valid,offline],license_has_more:false,license_next_cursor:null});catalog.createProduct.mockRejectedValueOnce(new Error("写入结果未知，Trace ID：write-1")).mockResolvedValueOnce({id:"product-1"});
    const user=userEvent.setup(),onChanged=vi.fn(async()=>undefined);render(<StoreProductManagerPage store={{id:storeId,name:"测试店",slug:"test-store",store_type:"merchant",status:"active"}} onBack={vi.fn()} onChanged={onChanged} />);
    await user.click(await screen.findByRole("button",{name:"新增商品"}));await user.selectOptions(await screen.findByLabelText("平台商品分类 *"),category.id);await user.click(await screen.findByRole("radio",{name:"IP 授权"}));const offlineOption=await screen.findByRole("option",{name:/线下限定/});expect(offlineOption).toBeDisabled();await user.selectOptions(screen.getByLabelText("当前有效 IP 授权"),valid.id);
    await user.type(screen.getByPlaceholderText("商品名称 *"),"授权商品");await user.type(screen.getByPlaceholderText("价格 *"),"99");await user.type(screen.getByPlaceholderText("也可以粘贴已有图片 URL"),"https://example.test/p.webp");
    const submit=screen.getByRole("button",{name:"提交平台审核"});await user.click(submit);expect(await screen.findByText(/写入结果未知/)).toBeInTheDocument();await user.click(submit);await waitFor(()=>expect(catalog.createProduct).toHaveBeenCalledTimes(2));
    const firstKey=catalog.createProduct.mock.calls[0][1],retryKey=catalog.createProduct.mock.calls[1][1];expect(firstKey).toMatch(/^[0-9a-f-]{36}$/u);expect(retryKey).toBe(firstKey);expect(catalog.createProduct.mock.calls[1][0]).toMatchObject({category:"平台配饰",category_id:category.id,brand_id:brandId,ip_license_id:valid.id,status:"pending_review"});expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("retains the exact write intent until the authoritative product reread succeeds",async()=>{
    const storeId="c1000000-0000-4000-8000-000000000001";catalog.listMerchantProducts.mockResolvedValueOnce({items:[],next_cursor:null,has_more:false}).mockRejectedValueOnce(new Error("权威重读失败，Trace ID：read-1")).mockResolvedValueOnce({items:[product("c9000000-0000-4000-8000-000000000009","无品牌商品")],next_cursor:null,has_more:false});catalog.listMerchantPolicyOptions.mockResolvedValue({checked_at:"2026-09-02T01:02:03.123456Z",store_id:storeId,collection:"all",brands:[],brand_has_more:false,brand_next_cursor:null,licenses:[],license_has_more:false,license_next_cursor:null});catalog.createProduct.mockResolvedValue({id:"c9000000-0000-4000-8000-000000000009"});
    const user=userEvent.setup(),onChanged=vi.fn(async()=>undefined);render(<StoreProductManagerPage store={{id:storeId,name:"测试店",slug:"test-store",store_type:"merchant",status:"active"}} onBack={vi.fn()} onChanged={onChanged} />);await user.click(await screen.findByRole("button",{name:"新增商品"}));await user.selectOptions(await screen.findByLabelText("平台商品分类 *"),category.id);await user.type(screen.getByPlaceholderText("商品名称 *"),"无品牌商品");await user.type(screen.getByPlaceholderText("价格 *"),"88");await user.type(screen.getByPlaceholderText("也可以粘贴已有图片 URL"),"https://example.test/no-brand.webp");
    const submit=screen.getByRole("button",{name:"提交平台审核"});await user.click(submit);expect(await screen.findByText(/权威商品列表重读失败/)).toHaveTextContent("Trace ID：read-1");await user.click(submit);await waitFor(()=>expect(catalog.createProduct).toHaveBeenCalledTimes(2));expect(catalog.createProduct.mock.calls[1][1]).toBe(catalog.createProduct.mock.calls[0][1]);expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("keeps variant continuation failures visible and deduplicates the retried page",async()=>{
    const first=variant("c6000000-0000-4000-8000-000000000006","黑色"),second=variant("c7000000-0000-4000-8000-000000000007","白色");catalog.listMerchantProducts.mockResolvedValue({items:[product("c2000000-0000-4000-8000-000000000002","分页规格商品")],next_cursor:null,has_more:false});catalog.listMerchantProductVariants.mockResolvedValueOnce({items:[first],next_cursor:"variant-cursor",has_more:true}).mockRejectedValueOnce(new Error("规格续页失败，Trace ID：variant-page")).mockResolvedValueOnce({items:[first,second],next_cursor:null,has_more:false});
    const user=userEvent.setup();render(<StoreProductManagerPage store={{id:"c1000000-0000-4000-8000-000000000001",name:"测试店",slug:"test-store",store_type:"merchant",status:"active"}} onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)} />);await user.click(await screen.findByRole("button",{name:"规格"}));expect(await screen.findByText("黑色",{},{timeout:5000})).toBeInTheDocument();expect(screen.getByText("已加载 1 个规格，可继续加载")).toHaveAttribute("aria-live","polite");
    await user.click(screen.getByRole("button",{name:"加载更多规格"}));expect(await screen.findByRole("alert")).toHaveTextContent("variant-page");await user.click(screen.getByRole("button",{name:"重试加载下一页规格"}));expect(await screen.findByText("白色")).toBeInTheDocument();expect(screen.getAllByText("黑色")).toHaveLength(1);expect(screen.getByText("已加载全部 2 个规格")).toBeInTheDocument();expect(catalog.listMerchantProductVariants).toHaveBeenNthCalledWith(3,"c2000000-0000-4000-8000-000000000002",{cursor:"variant-cursor",limit:20});
  });

  it("reuses the exact variant create intent after failure and confirms an authoritative reread",async()=>{
    catalog.listMerchantProducts.mockResolvedValue({items:[product("c2000000-0000-4000-8000-000000000002","幂等规格商品")],next_cursor:null,has_more:false});catalog.createMerchantProductVariant.mockRejectedValueOnce(new Error("规格写入结果未知，Trace ID：variant-write")).mockResolvedValueOnce(variant("c8000000-0000-4000-8000-000000000008","银色"));
    const user=userEvent.setup(),onChanged=vi.fn(async()=>undefined);render(<StoreProductManagerPage store={{id:"c1000000-0000-4000-8000-000000000001",name:"测试店",slug:"test-store",store_type:"merchant",status:"active"}} onBack={vi.fn()} onChanged={onChanged} />);await user.click(await screen.findByRole("button",{name:"规格"}));await user.click(await screen.findByRole("button",{name:"新增单个规格"}));await user.type(screen.getByLabelText("规格名称（必填）"),"银色");await user.clear(screen.getByLabelText("库存数量"));await user.type(screen.getByLabelText("库存数量"),"3");
    const submit=screen.getByRole("button",{name:"添加规格"});await user.click(submit);expect(await screen.findByRole("alert")).toHaveTextContent("variant-write");await user.click(submit);await waitFor(()=>expect(catalog.createMerchantProductVariant).toHaveBeenCalledTimes(2));const firstKey=catalog.createMerchantProductVariant.mock.calls[0][2],retryKey=catalog.createMerchantProductVariant.mock.calls[1][2];expect(firstKey).toMatch(/^[0-9a-f-]{36}$/u);expect(retryKey).toBe(firstKey);expect(onChanged).toHaveBeenCalledTimes(1);expect(await screen.findByRole("status")).toHaveTextContent("权威列表已更新");
  });
});
