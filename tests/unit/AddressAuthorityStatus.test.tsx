import { fireEvent,render,screen } from "@testing-library/react";
import { describe,expect,it,vi } from "vitest";

import { AddressAuthorityStatus } from "../../src/app/features/addresses/AddressAuthorityStatus";

describe("AddressAuthorityStatus",()=>{
  it("announces an unconfirmed collection and exposes a read-only retry",()=>{
    const retry=vi.fn();
    render(<AddressAuthorityStatus readStatus={{busy:false,confirmed:false,failure:{code:"ADDRESS_AUTHORITY_READ_FAILED",message:"地址读取失败",traceId:"trace-address"}}} mutation={null} onRetryRead={retry}/>);
    expect(screen.getByRole("alert")).toHaveTextContent("不能据此判断地址为空");
    expect(screen.getByRole("alert")).toHaveTextContent("trace-address");
    fireEvent.click(screen.getByRole("button",{name:"重新读取收货地址"}));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("separates a verified write receipt from its exact authority read",()=>{
    render(<AddressAuthorityStatus readStatus={{busy:false,confirmed:true,failure:null}} mutation={{status:"succeeded",key:"intent",failure:null,receipt:{idempotencyKey:"intent",replayed:false,requestId:"address-write"},authorityRequestId:"address-get"}} onRetryRead={vi.fn()}/>);
    expect(screen.getByText("地址已获服务端权威确认")).toBeInTheDocument();
    expect(screen.getByText(/address-write/u)).toBeInTheDocument();
    expect(screen.getByText(/address-get/u)).toBeInTheDocument();
  });
});
