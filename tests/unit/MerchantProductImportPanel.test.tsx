import { configure,fireEvent,render,screen,waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach,describe,expect,it,vi } from "vitest";

const catalog=vi.hoisted(()=>({importProducts:vi.fn(),preflightProductImport:vi.fn()}));
const merchant=vi.hoisted(()=>({listMerchantCatalogTaskItems:vi.fn(),listMerchantCatalogTasks:vi.fn()}));
vi.mock("../../src/app/features/catalog/api",()=>catalog);vi.mock("../../src/app/features/merchant/api",()=>merchant);

import { MerchantProductImportPanel } from "../../src/app/features/catalog/MerchantProductImportPanel";

configure({asyncUtilTimeout:5000});
const task={id:"e8000000-0000-4000-8000-000000000008",deployment_scope:"production" as const,task_type:"product_import" as const,status:"completed" as const,item_count:1,success_count:1,failure_count:0,created_at:"2026-09-02T01:00:00.123456Z",updated_at:"2026-09-02T01:00:01.123456Z"};

describe("MerchantProductImportPanel",()=>{
  beforeEach(()=>{for(const mock of [...Object.values(catalog),...Object.values(merchant)])mock.mockReset();merchant.listMerchantCatalogTasks.mockResolvedValue({items:[],next_cursor:null,has_more:false});merchant.listMerchantCatalogTaskItems.mockResolvedValue({items:[{id:"e9000000-0000-4000-8000-000000000009",source_row:1,target_type:"product",target_id:"ea000000-0000-4000-8000-000000000010",status:"succeeded",error_code:null,error_message:null,created_at:task.created_at,updated_at:task.updated_at}],next_cursor:null,has_more:false});});

  it("reuses one caller intent across an ambiguous write and confirms authoritative rereads",async()=>{
    catalog.preflightProductImport.mockImplementation(async(rows:unknown[],key:string)=>({valid:true,checked_at:"2026-09-02T01:00:00.123456Z",task_type:"product_import",deployment_scope:"production",item_count:rows.length,fingerprint:"f".repeat(64),items:[{name:"导入商品",category:"平台配饰",category_id:"eb000000-0000-4000-8000-000000000011",base_price:99,status:"draft"}],errors:[],key}));catalog.importProducts.mockRejectedValueOnce(new Error("写入结果未知，Trace ID：import-write")).mockResolvedValueOnce({task,count:1});merchant.listMerchantCatalogTasks.mockResolvedValueOnce({items:[],next_cursor:null,has_more:false}).mockResolvedValue({items:[task],next_cursor:null,has_more:false});
    const user=userEvent.setup(),onImported=vi.fn(async()=>true);render(<MerchantProductImportPanel storeName="测试店" onImported={onImported}/>);fireEvent.change(screen.getByLabelText("JSON 或 CSV 商品数据"),{target:{value:'[{"name":"导入商品","category":"平台配饰","base_price":99}]'}});const submit=screen.getByRole("button",{name:"预检并导入本店商品"});await user.click(submit);expect(await screen.findByRole("alert")).toHaveTextContent("Trace ID：import-write");await user.click(submit);expect(await screen.findByRole("status")).toHaveTextContent("商品列表与任务结果均已权威重读");
    expect(catalog.importProducts).toHaveBeenCalledTimes(2);expect(catalog.importProducts.mock.calls[1][1]).toBe(catalog.importProducts.mock.calls[0][1]);expect(catalog.preflightProductImport.mock.calls[1][1]).toBe(catalog.preflightProductImport.mock.calls[0][1]);expect(catalog.importProducts.mock.calls[1][0]).toEqual([expect.objectContaining({category_id:"eb000000-0000-4000-8000-000000000011"})]);expect(onImported).toHaveBeenCalledTimes(1);expect(merchant.listMerchantCatalogTaskItems).toHaveBeenCalledWith(task.id,{cursor:undefined,limit:20});
  });

  it("keeps task continuation failure visible and deduplicates the retried page",async()=>{
    const second={...task,id:"ec000000-0000-4000-8000-000000000012",created_at:"2026-09-02T00:59:00.123456Z"};merchant.listMerchantCatalogTasks.mockResolvedValueOnce({items:[task],next_cursor:"task-cursor",has_more:true}).mockRejectedValueOnce(new Error("任务续页失败，Trace ID：task-page")).mockResolvedValueOnce({items:[task,second],next_cursor:null,has_more:false});
    const user=userEvent.setup();render(<MerchantProductImportPanel storeName="测试店" onImported={vi.fn(async()=>true)}/>);expect(await screen.findByText("成功 1 / 1，失败 0")).toBeInTheDocument();await user.click(screen.getByRole("button",{name:"加载更多任务"}));expect(await screen.findByRole("alert")).toHaveTextContent("task-page");await user.click(screen.getByRole("button",{name:"重试加载更多任务"}));await waitFor(()=>expect(screen.getAllByText("成功 1 / 1，失败 0")).toHaveLength(2));expect(merchant.listMerchantCatalogTasks).toHaveBeenNthCalledWith(3,{cursor:"task-cursor",limit:20});
  });
});
