import { fireEvent,render,screen } from "@testing-library/react";
import { describe,expect,it,vi } from "vitest";

import { ConsumerAfterSalesForm,ConsumerAfterSalesList } from "../../src/app/features/after-sales/ConsumerAfterSalesSections";
import type { AfterSaleRequest } from "../../src/app/features/after-sales/types";

const base:AfterSaleRequest={id:"a6300000-0000-4000-8000-000000000011",request_no:"AS-A11",order_id:"a6300000-0000-4000-8000-000000000012",fulfillment_id:"a6300000-0000-4000-8000-000000000013",request_type:"refund_only",status:"merchant_rejected",reason:"需要权威复核",requested_amount:88,approved_amount:null,version:1,created_at:"2026-09-03T00:00:00.123456Z",updated_at:"2026-09-03T00:00:00.123456Z",response_due_at:null,store_name:"权威店铺",fulfillment_status:"paid"};

describe("consumer after-sales accessible sections",()=>{
  it("labels the create form and keeps its submission explicitly disabled",()=>{
    render(<ConsumerAfterSalesForm busy={false} onCancel={vi.fn()} onSubmit={vi.fn()} reason="短" setReason={vi.fn()} setType={vi.fn()} type="refund_only"/>);
    expect(screen.getByLabelText("售后类型")).toBeVisible();
    expect(screen.getByLabelText("问题说明")).toHaveAccessibleDescription();
    expect(screen.getByRole("button",{name:"提交申请"})).toBeDisabled();
  });

  it("exposes only actions permitted by the current consumer state",()=>{
    const onAction=vi.fn(),onMessages=vi.fn();render(<ConsumerAfterSalesList items={[base,{...base,id:"a6300000-0000-4000-8000-000000000014",request_no:"AS-A14",status:"resolved"}]} loading={false} error="" onRetry={vi.fn()} mutationBusy="" onAction={onAction} onMessages={onMessages}/>);
    fireEvent.click(screen.getByRole("button",{name:"平台复核"}));
    fireEvent.click(screen.getByRole("button",{name:"撤回"}));
    expect(onAction.mock.calls.map(call=>call[1])).toEqual(["escalate","withdraw"]);
    fireEvent.click(screen.getAllByRole("button",{name:"沟通记录"})[0]!);
    expect(onMessages).toHaveBeenCalledWith(base);
    expect(screen.getAllByRole("button")).toHaveLength(4);
  });
});
