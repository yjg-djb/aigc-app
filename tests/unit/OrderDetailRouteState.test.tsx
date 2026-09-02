import { fireEvent,render,screen,waitFor } from "@testing-library/react";
import { describe,expect,it,vi } from "vitest";

import { OrderDetailPage } from "../../src/app/components/OrderDetailPage";
import { OrderDetailRouteState } from "../../src/app/features/orders/OrderDetailRouteState";
import type { DisplayOrder } from "../../src/app/utils/commerce";

const order:DisplayOrder={id:"#DEMO-ORDER",title:"演示订单",status:"待支付",step:0,date:"2026/9/2",delivery:"支付后开始处理订单",price:"¥99",material:"银",size:"12号",tracking:"待更新",itemIds:[],img:"/product.png"};

describe("order detail route states",()=>{
  it("announces loading and exposes an operable retry after an exact-read failure",()=>{
    const retry=vi.fn(),back=vi.fn(),{rerender}=render(<OrderDetailRouteState status="loading" error={null} onRetry={retry} onBack={back}/>);
    expect(screen.getByRole("status")).toHaveTextContent("精确订单");
    expect(screen.getByRole("region",{name:"正在读取订单详情"})).toHaveAttribute("aria-busy","true");
    rerender(<OrderDetailRouteState status="error" error="读取失败（Trace ID：order-trace-1）" onRetry={retry} onBack={back}/>);
    expect(screen.getByRole("alert")).toHaveTextContent("Trace ID：order-trace-1");
    fireEvent.click(screen.getByRole("button",{name:"重新读取"}));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("focuses the exact detail heading and does not expose disabled sharing as success",async()=>{
    render(<OrderDetailPage accountId={null} order={order} onBack={vi.fn()} onSupport={vi.fn()} onBuyAgain={vi.fn()}/>);
    const heading=screen.getByRole("heading",{name:"订单详情"});
    await waitFor(()=>expect(heading).toHaveFocus());
    expect(screen.queryByRole("button",{name:"分享订单"})).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:"联系客服"})).toBeVisible();
    expect(screen.getByRole("button",{name:"再次购买"})).toBeVisible();
  });
});
