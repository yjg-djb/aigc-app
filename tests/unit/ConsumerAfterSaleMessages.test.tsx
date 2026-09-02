import { fireEvent,render,screen } from "@testing-library/react";
import { describe,expect,it,vi } from "vitest";

const {send}=vi.hoisted(()=>({send:vi.fn().mockResolvedValue(true)}));
vi.mock("../../src/app/features/after-sales/useConsumerAfterSaleMessages",()=>({useConsumerAfterSaleMessages:()=>({items:[{id:"a9300000-0000-4000-8000-000000000021",request_id:"a9300000-0000-4000-8000-000000000012",sender_role:"merchant",audience:"participants",body:"商家正在核对",attachments:[],created_at:"2026-09-03T00:00:00.123456Z"}],nextCursor:null,loading:false,error:"",pageBusy:false,pageError:"",sendBusy:false,sendError:"",notice:"",refresh:vi.fn(),loadMore:vi.fn(),send})}));

import { ConsumerAfterSaleMessages } from "../../src/app/features/after-sales/ConsumerAfterSaleMessages";
import type { AfterSaleRequest } from "../../src/app/features/after-sales/types";

const request:AfterSaleRequest={id:"a9300000-0000-4000-8000-000000000012",request_no:"AS-MESSAGE",order_id:"a9300000-0000-4000-8000-000000000013",fulfillment_id:"a9300000-0000-4000-8000-000000000014",request_type:"refund_only",status:"pending_merchant",reason:"需要核对",requested_amount:10,approved_amount:null,version:1,created_at:"2026-09-03T00:00:00.123456Z",updated_at:"2026-09-03T00:00:00.123456Z",response_due_at:null,store_name:"店铺",fulfillment_status:"paid"};

describe("consumer after-sale message view",()=>{
  it("labels the pure-text boundary and disables an empty send",()=>{
    render(<ConsumerAfterSaleMessages accountId="a9300000-0000-4000-8000-000000000011" request={request} onClose={vi.fn()}/>);
    expect(screen.getByLabelText("发送消息")).toHaveAccessibleDescription(/附件与媒体上传仍未开放/u);
    expect(screen.getByRole("button",{name:"发送纯文本消息"})).toBeDisabled();
    expect(screen.queryByRole("button",{name:/附件|上传/u})).not.toBeInTheDocument();
    expect(screen.getByText("商家正在核对")).toBeVisible();
    fireEvent.change(screen.getByLabelText("发送消息"),{target:{value:"请继续核对"}});
    fireEvent.click(screen.getByRole("button",{name:"发送纯文本消息"}));
    expect(send).toHaveBeenCalledWith("请继续核对");
  });
});
