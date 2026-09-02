import { configure,render,screen,waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach,describe,expect,it,vi } from "vitest";

const catalog=vi.hoisted(()=>({getMerchantInventoryAlerts:vi.fn(),listMerchantInventoryMovements:vi.fn()}));
vi.mock("../../src/app/features/catalog/api",()=>catalog);

import { MerchantInventoryCenter } from "../../src/app/features/merchant/MerchantInventoryCenter";

configure({asyncUtilTimeout:5000});
const alert=(id:string,name:string)=>({product_id:"a1000000-0000-4000-8000-000000000001",product_name:"库存商品",product_sku:"SKU-1",variant_id:id,variant_name:name,variant_sku:`SKU-${name}`,stock:1,low_stock_threshold:5,severity:"critical" as const});
const movement={id:"b1000000-0000-4000-8000-000000000001",product_id:"a1000000-0000-4000-8000-000000000001",variant_id:"a2000000-0000-4000-8000-000000000002",event_type:"decrease" as const,previous_stock:3,new_stock:1,delta:-2,source:"manual",reason:"库存合同",product_name:"库存商品",variant_name:"默认规格",variant_sku:"SKU-1",created_at:"2026-09-02T03:00:00.123456Z"};

describe("MerchantInventoryCenter",()=>{
  beforeEach(()=>{catalog.getMerchantInventoryAlerts.mockReset();catalog.listMerchantInventoryMovements.mockReset();});

  it("keeps alert and ledger failures independent and retries the exact continuation",async()=>{
    const first=alert("a2000000-0000-4000-8000-000000000002","第一页规格"),second=alert("a3000000-0000-4000-8000-000000000003","第二页规格");catalog.getMerchantInventoryAlerts.mockRejectedValueOnce(new Error("预警首屏失败，Trace ID：alert-first")).mockResolvedValueOnce({summary:{total:2,out_of_stock:0,critical:2,low:0},items:[first],next_cursor:"alert-cursor",has_more:true}).mockRejectedValueOnce(new Error("预警续页失败，Trace ID：alert-page")).mockResolvedValueOnce({summary:{total:2,out_of_stock:0,critical:2,low:0},items:[first,second],next_cursor:null,has_more:false});catalog.listMerchantInventoryMovements.mockResolvedValue({items:[movement],next_cursor:null,has_more:false});
    const user=userEvent.setup();render(<MerchantInventoryCenter/>);expect(await screen.findByText(/库存合同/u)).toBeInTheDocument();expect(await screen.findByRole("alert")).toHaveTextContent("Trace ID：alert-first");await user.click(screen.getByRole("button",{name:"重试读取库存预警"}));expect(await screen.findByLabelText("第一页规格库存 1")).toBeInTheDocument();expect(screen.getByText("已加载 1 / 2 条预警，可继续加载")).toBeInTheDocument();await user.click(screen.getByRole("button",{name:"加载更多预警"}));expect(await screen.findByRole("alert")).toHaveTextContent("Trace ID：alert-page");await user.click(screen.getByRole("button",{name:"重试加载更多预警"}));expect(await screen.findByLabelText("第二页规格库存 1")).toBeInTheDocument();await waitFor(()=>expect(screen.getAllByLabelText("第一页规格库存 1")).toHaveLength(1));expect(catalog.getMerchantInventoryAlerts).toHaveBeenNthCalledWith(3,{cursor:"alert-cursor",limit:20});expect(catalog.getMerchantInventoryAlerts).toHaveBeenNthCalledWith(4,{cursor:"alert-cursor",limit:20});expect(catalog.listMerchantInventoryMovements).toHaveBeenCalledTimes(1);
  },10000);
});
