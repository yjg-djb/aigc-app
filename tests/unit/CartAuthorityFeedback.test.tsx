import { fireEvent,render,screen } from "@testing-library/react";
import { describe,expect,it,vi } from "vitest";

import { CartAuthorityFeedback } from "../../src/app/features/cart/CartAuthorityFeedback";

const idle={busy:false,failure:null} as const;

describe("CartAuthorityFeedback",()=>{
  it("announces a failed write with trace evidence and an explicit same-intent retry",()=>{
    const retry=vi.fn();
    render(<CartAuthorityFeedback mutation={{operation:"quantity",key:"intent",status:"failed",failure:{code:"CART_MUTATION_AUTHORITY_MISMATCH",message:"权威状态不一致",traceId:"trace-cart"},receipt:null,authorityRequestId:null}} readStatus={idle} onRetryMutation={retry} onRetryRead={vi.fn()}/>);
    expect(screen.getByRole("alert")).toHaveTextContent("本地购物车未改变");
    expect(screen.getByRole("alert")).toHaveTextContent("trace-cart");
    fireEvent.click(screen.getByRole("button",{name:"使用同一幂等意图重试"}));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("exposes an authoritative read failure and retry without claiming an empty cart",()=>{
    const retry=vi.fn();
    render(<CartAuthorityFeedback mutation={null} readStatus={{busy:false,failure:{code:"CART_AUTHORITY_READ_FAILED",message:"读取失败",traceId:null}}} onRetryMutation={vi.fn()} onRetryRead={retry}/>);
    expect(screen.getByRole("alert")).toHaveTextContent("未获得服务端权威读取");
    fireEvent.click(screen.getByRole("button",{name:"重新读取购物车"}));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
