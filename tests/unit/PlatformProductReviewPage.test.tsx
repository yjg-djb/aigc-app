import { render,screen,waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach,describe,expect,it,vi } from "vitest";

const catalog=vi.hoisted(()=>({listProductReviews:vi.fn(),reviewProduct:vi.fn(),reviewProductsBatch:vi.fn()}));
vi.mock("../../src/app/features/catalog/api",()=>catalog);

import { PlatformProductReviewPage } from "../../src/app/components/PlatformProductReviewPage";
import type { ProductReviewQueueItem } from "../../src/app/features/catalog/types";

function item(id:string,name:string,status:ProductReviewQueueItem["status"]="pending_review"):ProductReviewQueueItem{return{id,store_id:"c1000000-0000-4000-8000-000000000001",store_name:"审核测试店",sku:null,name,category:"配饰",description:"审核队列测试商品",cover_url:null,base_price:99,customizable:true,status,submitted_at:"2026-09-01T00:00:00.000Z",reviewed_at:null,review_reason:null,current_review_version_id:status==="pending_review"?id.replace("c2","c9"):null,updated_at:"2026-09-01T00:00:00.000Z"};}

describe("PlatformProductReviewPage",()=>{
  beforeEach(()=>{for(const mock of Object.values(catalog))mock.mockReset();vi.restoreAllMocks();vi.spyOn(window,"confirm").mockReturnValue(true);});

  it.each([
    ["configured", "fixed", 29, "每件另收定制费", "¥0.29"],
    ["configured", "included", 0, "商品价格已包含定制费", "¥0.00"],
    ["configured", "disabled", 0, "暂不支持定制购买", null],
    ["unconfigured", null, null, "本次提交未配置定制计价", null],
    ["invalid", null, null, "本次提交的计价规则异常", null],
    ["unavailable", null, null, "本次审核的计价记录缺失", null],
  ] as const)("shows version-bound %s/%s pricing", async (status, mode, fee, message, amount) => {
    const row=item("c2000000-0000-4000-8000-000000000002","计价审核商品");
    row.commerce_review={review_version_id:row.current_review_version_id,status,mode,fee_minor:fee,scope:status==="configured"?"正面刻字":null};
    catalog.listProductReviews.mockResolvedValue({items:[row],next_cursor:null,has_more:false});
    const user=userEvent.setup();render(<PlatformProductReviewPage onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)}/>);
    await user.click(await screen.findByRole("button",{name:/计价审核商品/}));
    const section=screen.getByRole("region",{name:"本次提交的定制计价"});
    expect(section).toHaveTextContent(message);
    if(amount)expect(section).toHaveTextContent(amount);else expect(section).not.toHaveTextContent("¥0.00");
    if(status==="configured")expect(section).toHaveTextContent("正面刻字");
    expect(catalog.reviewProduct).not.toHaveBeenCalled();
  });

  it("does not display fees from another review version",async()=>{
    const row=item("c2000000-0000-4000-8000-000000000002","错版审核商品");
    row.commerce_review={review_version_id:"c8000000-0000-4000-8000-000000000008",status:"configured",mode:"fixed",fee_minor:9900,scope:"其他版本"};
    catalog.listProductReviews.mockResolvedValue({items:[row],next_cursor:null,has_more:false});
    const user=userEvent.setup();render(<PlatformProductReviewPage onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)}/>);
    await user.click(await screen.findByRole("button",{name:/错版审核商品/}));
    const section=screen.getByRole("region",{name:"本次提交的定制计价"});
    expect(section).toHaveTextContent("版本不匹配");expect(section).not.toHaveTextContent("其他版本");
  });

  it("retries continuation, deduplicates pages, keeps cross-page selection, and reuses an ambiguous batch key",async()=>{
    const first=item("c2000000-0000-4000-8000-000000000002","第一页审核商品"),second=item("c3000000-0000-4000-8000-000000000003","第二页审核商品");
    catalog.listProductReviews.mockResolvedValueOnce({items:[first],next_cursor:"review-cursor",has_more:true}).mockRejectedValueOnce(new Error("续页失败，Trace ID: review-page")).mockResolvedValueOnce({items:[first,second],next_cursor:null,has_more:false}).mockResolvedValueOnce({items:[],next_cursor:null,has_more:false});
    catalog.reviewProductsBatch.mockRejectedValueOnce(new Error("提交结果未知，Trace ID: review-batch")).mockResolvedValueOnce({batch:{id:"batch",status:"completed",total_count:2,succeeded_count:2,failed_count:0},items:[]});
    const user=userEvent.setup();render(<PlatformProductReviewPage onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)}/>);
    expect(await screen.findByText("第一页审核商品")).toBeInTheDocument();expect(catalog.listProductReviews).toHaveBeenNthCalledWith(1,{status:"pending_review",cursor:undefined,limit:20});
    await user.click(screen.getByRole("button",{name:"加载更多审核商品"}));expect(await screen.findByRole("alert")).toHaveTextContent("Trace ID: review-page");
    await user.click(screen.getByRole("button",{name:"重试加载下一页"}));expect(await screen.findByText("第二页审核商品")).toBeInTheDocument();expect(screen.getAllByText("第一页审核商品")).toHaveLength(1);
    await user.click(screen.getByRole("checkbox",{name:"选择第一页审核商品"}));await user.click(screen.getByRole("checkbox",{name:"选择第二页审核商品"}));expect(screen.getByText("已选择 2/50 件；可跨已加载页面选择")).toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:"批量通过 2"}));expect(await screen.findByRole("alert")).toHaveTextContent("Trace ID: review-batch");
    await user.click(screen.getByRole("button",{name:"批量通过 2"}));expect(await screen.findByText("批量审核回执已确认：成功 2 件，失败 0 件，权威队列已重读")).toBeInTheDocument();
    expect(catalog.reviewProductsBatch).toHaveBeenCalledTimes(2);expect(catalog.reviewProductsBatch.mock.calls[0]?.[3]).toBe(catalog.reviewProductsBatch.mock.calls[1]?.[3]);expect(catalog.reviewProductsBatch.mock.calls[0]?.[0]).toHaveLength(2);
  });

  it("discards a late page after the administrator changes status",async()=>{
    let resolvePending:(value:unknown)=>void=()=>undefined;const pending=new Promise(resolve=>{resolvePending=resolve;});const oldItem=item("c2000000-0000-4000-8000-000000000002","迟到待审核商品"),activeItem=item("c4000000-0000-4000-8000-000000000004","当前已通过商品","active");
    catalog.listProductReviews.mockImplementation(({status}:{status:string})=>status==="pending_review"?pending:Promise.resolve({items:[activeItem],next_cursor:null,has_more:false}));
    const user=userEvent.setup();render(<PlatformProductReviewPage onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)}/>);await waitFor(()=>expect(catalog.listProductReviews).toHaveBeenCalledWith({status:"pending_review",cursor:undefined,limit:20}));
    await user.click(screen.getByRole("button",{name:"已通过"}));expect(await screen.findByText("当前已通过商品")).toBeInTheDocument();resolvePending({items:[oldItem],next_cursor:null,has_more:false});
    await waitFor(()=>expect(screen.queryByText("迟到待审核商品")).not.toBeInTheDocument());expect(screen.getByText("当前已通过商品")).toBeInTheDocument();
  });
});
