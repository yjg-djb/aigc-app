import { render,screen,waitFor,within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach,describe,expect,it,vi } from "vitest";

const catalog=vi.hoisted(()=>({listProductReviews:vi.fn(),reviewProduct:vi.fn(),reviewProductsBatch:vi.fn()}));
vi.mock("../../src/app/features/catalog/api",()=>catalog);

import { PlatformProductReviewPage } from "../../src/app/components/PlatformProductReviewPage";
import type { ProductReviewQueueItem } from "../../src/app/features/catalog/types";

function item(id:string,name:string):ProductReviewQueueItem{return{id,store_id:"c1000000-0000-4000-8000-000000000001",store_name:"审核测试店",sku:null,name,category:"配饰",description:"审核队列测试商品",cover_url:null,base_price:99,customizable:true,status:"pending_review",submitted_at:"2026-09-01T00:00:00.000Z",reviewed_at:null,review_reason:null,current_review_version_id:id.replace("c2","c9"),updated_at:"2026-09-01T00:00:00.000Z"};}

describe("platform product review console layout",()=>{
  beforeEach(()=>{for(const mock of Object.values(catalog))mock.mockReset();vi.restoreAllMocks();});

  it("keeps the queue visible while the open product is reviewed in the side panel",async()=>{
    const first=item("c2000000-0000-4000-8000-000000000002","控制台审核商品"),second=item("c2000000-0000-4000-8000-000000000003","队列中的另一件");
    catalog.listProductReviews.mockResolvedValue({items:[first,second],next_cursor:null,has_more:false});
    catalog.reviewProduct.mockResolvedValue({});
    const user=userEvent.setup();
    render(<PlatformProductReviewPage onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)} layout="console"/>);
    await user.click(await screen.findByRole("button",{name:/控制台审核商品/u}));
    const panel=screen.getByRole("complementary",{name:"商品审核详情"});
    expect(within(panel).getByRole("heading",{name:"控制台审核商品"})).toBeInTheDocument();
    expect(screen.getByRole("button",{name:/队列中的另一件/u})).toBeInTheDocument(); // Queue stays on screen.
    await user.click(within(panel).getByRole("button",{name:"审核并上架"}));
    await waitFor(()=>expect(catalog.reviewProduct).toHaveBeenCalledWith(first.id,"approve","",first.current_review_version_id,expect.stringMatching(/^[0-9a-f-]{36}$/u)));
    expect(await screen.findByText(/商品审核回执已确认/u)).toHaveAttribute("role","status");
    await waitFor(()=>expect(screen.queryByRole("complementary",{name:"商品审核详情"})).toBeNull());
  });

  it("closes the side panel without submitting anything",async()=>{
    catalog.listProductReviews.mockResolvedValue({items:[item("c2000000-0000-4000-8000-000000000002","关闭测试商品")],next_cursor:null,has_more:false});
    const user=userEvent.setup();
    render(<PlatformProductReviewPage onBack={vi.fn()} onChanged={vi.fn(async()=>undefined)} layout="console"/>);
    await user.click(await screen.findByRole("button",{name:/关闭测试商品/u}));
    await user.click(screen.getByRole("button",{name:"关闭商品审核详情"}));
    expect(screen.queryByRole("complementary",{name:"商品审核详情"})).toBeNull();
    expect(catalog.reviewProduct).not.toHaveBeenCalled();
  });
});
