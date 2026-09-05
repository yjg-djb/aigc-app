import { fireEvent,render,screen } from "@testing-library/react";
import { describe,expect,it,vi } from "vitest";
import { CreationAuthorityFeedback } from "../../src/app/features/creations/CreationAuthorityFeedback";

describe("CreationAuthorityFeedback",()=>{
  it("announces a stable failure and exposes same-intent retry",()=>{
    const retry=vi.fn();render(<CreationAuthorityFeedback status={{status:"failed",key:"key",failure:{code:"CREATION_OUTCOME_UNKNOWN",message:"作品结果未知",traceId:"creation-trace"},receipt:null,authorityRequestId:null}} onRetry={retry}/>);
    expect(screen.getByRole("alert")).toHaveTextContent("CREATION_OUTCOME_UNKNOWN");expect(screen.getByRole("alert")).toHaveTextContent("creation-trace");fireEvent.click(screen.getByRole("button",{name:"使用同一草稿幂等意图重试"}));expect(retry).toHaveBeenCalledTimes(1);
  });

  it("shows both write and authority evidence after success",()=>{
    render(<CreationAuthorityFeedback status={{status:"succeeded",key:"key",failure:null,receipt:{idempotencyKey:"key",replayed:true,requestId:"creation-write"},authorityRequestId:"creation-authority"}} onRetry={vi.fn()}/>);
    expect(screen.getByText(/creation-write/u)).toBeInTheDocument();expect(screen.getByText(/creation-authority/u)).toBeInTheDocument();expect(screen.getByText(/幂等回放：是/u)).toBeInTheDocument();
  });
});
