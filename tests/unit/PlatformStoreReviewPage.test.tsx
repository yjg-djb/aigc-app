import { render,screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach,describe,expect,it,vi } from "vitest";

const merchant=vi.hoisted(()=>({
  getStoreGovernanceDetail:vi.fn(),listStoreApplications:vi.fn(),listStoreGovernanceHistory:vi.fn(),reviewStoreApplication:vi.fn(),updateStoreQualification:vi.fn(),
}));
vi.mock("../../src/app/features/merchant/api",()=>merchant);
vi.mock("../../src/app/features/management/PrivateTrustImage",()=>({PrivateTrustImage:()=> <span>入驻营业执照</span>}));

import { PlatformStoreReviewPage } from "../../src/app/components/PlatformStoreReviewPage";
import { ApiRequestError } from "../../src/app/services/httpClient";
import type { StoreApplication,StoreGovernanceEvent,StoreGovernanceQueueItem } from "../../src/app/features/merchant/types";

function queueItem(id:string,name:string):StoreGovernanceQueueItem{return{id,name,store_type:"merchant",logo_url:null,description:"治理队列测试店铺",status:"pending",application_entity_name:`${name}主体`,submitted_at:"2026-09-02T00:00:00.000001Z",qualification_type:"营业执照",qualification_expires_at:"2027-09-02T00:00:00.000000Z",qualification_state:"current",updated_at:"2026-09-02T00:00:00.000001Z"};}
function detail(item:StoreGovernanceQueueItem):StoreApplication{return{...item,review_revision:"a".repeat(64),slug:`store-${item.id.slice(0,4)}`,application:{entity_type:"company",entity_name:item.application_entity_name||undefined,contact_name:"治理联系人",contact_phone:"13800000000",product_categories:["配饰"]},qualification_number:"LICENSE-001"};}
function historyItem(id:string,storeId:string,action:StoreGovernanceEvent["action"]="qualification_update"):StoreGovernanceEvent{return{id,store_id:storeId,action,from_status:"pending",to_status:"pending",reason:"治理记录测试",created_at:"2026-09-02T00:00:00.000001Z"};}

describe("PlatformStoreReviewPage",()=>{
  beforeEach(()=>{for(const mock of Object.values(merchant))mock.mockReset();});
  it("prefills the submitted license and requires explicit term, evidence and a saved review before approval", async () => {
    const item = { ...queueItem("d1000000-0000-4000-8000-000000000099","执照测试店铺"),
      qualification_state: "missing" as const, qualification_type: null, qualification_expires_at: null };
    const pending = { ...detail(item), qualification_number: null, application:{
      license_file_id: "file", credit_code: "91440300123456789X", entity_type: "company" as const,
    } };
    merchant.listStoreApplications.mockResolvedValue({items:[item],next_cursor:null,has_more:false});
    merchant.listStoreGovernanceHistory.mockResolvedValue({items:[],next_cursor:null,has_more:false});
    merchant.getStoreGovernanceDetail.mockResolvedValueOnce(pending).mockResolvedValue({
      ...pending, qualification_state: "current", qualification_type:"营业执照", qualification_number:pending.application.credit_code,
      qualification_expires_at:"9999-12-31T15:59:59.999+00:00", review_revision:"b".repeat(64),
    });
    merchant.updateStoreQualification.mockResolvedValue({});
    const user=userEvent.setup();
    render(<PlatformStoreReviewPage onBack={vi.fn()} />);
    await user.click(await screen.findByRole("button",{name:/执照测试店铺.*待平台核验/u}));
    expect(await screen.findByLabelText("资质类型")).toHaveValue("营业执照");
    expect(screen.getByLabelText("资质编号")).toHaveValue(pending.application.credit_code);
    expect(screen.queryByText("待补资质")).not.toBeInTheDocument();
    expect(screen.getByLabelText("有效期")).toHaveValue("");
    expect(screen.getByRole("button",{name:"审核通过"})).toBeDisabled();
    await user.click(screen.getByLabelText("长期有效"));
    expect(screen.getByRole("button",{name:"保存资质"})).toBeDisabled();
    await user.type(screen.getByLabelText("核验依据"),"核对测试执照");
    expect(screen.queryByLabelText("有效期")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:"保存资质"}));
    expect(await screen.findByText("商家资质回执已确认，权威详情与治理记录已重读")).toBeInTheDocument();
    expect(merchant.updateStoreQualification.mock.calls[0][1]).toMatchObject({
      qualification_type:"营业执照", qualification_number:pending.application.credit_code,
      qualification_expires_at:"9999-12-31T15:59:59.999Z", reason:"核对测试执照",
    });
    expect(screen.getByLabelText("长期有效")).toBeChecked();
    expect(screen.getByRole("button",{name:"审核通过"})).toBeEnabled();
    expect(merchant.reviewStoreApplication).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText("长期有效"));
    expect(screen.getByLabelText("有效期")).toHaveValue("");
    expect(screen.getByRole("button",{name:"审核通过"})).toBeDisabled();
  });
  it("keeps a missing license number blank for manual verification",async()=>{
    const item = queueItem("d1000000-0000-4000-8000-000000000088","缺编号店铺");
    merchant.listStoreApplications.mockResolvedValue({items:[item],next_cursor:null,has_more:false});
    merchant.listStoreGovernanceHistory.mockResolvedValue({items:[],next_cursor:null,has_more:false});
    merchant.getStoreGovernanceDetail.mockResolvedValue({...detail(item),qualification_type:null,qualification_number:null,
      qualification_state:"missing",qualification_expires_at:null,application:{license_file_id:"file"}});
    const user=userEvent.setup();
    render(<PlatformStoreReviewPage onBack={vi.fn()} />);
    await user.click(await screen.findByRole("button",{name:/缺编号店铺/u}));
    expect(await screen.findByLabelText("资质类型")).toHaveValue("营业执照");
    expect(screen.getByLabelText("资质编号")).toHaveValue("");
    expect(screen.getByLabelText("长期有效")).not.toBeChecked();
    expect(screen.getByRole("button",{name:"保存资质"})).toBeDisabled();
  });
  it("preserves qualification retry intent but requires a fresh detail after a version conflict",async()=>{
    const item=queueItem("d1000000-0000-4000-8000-000000000001","资质版本店铺");
    merchant.listStoreApplications.mockResolvedValue({items:[item],next_cursor:null,has_more:false});
    merchant.listStoreGovernanceHistory.mockResolvedValue({items:[],next_cursor:null,has_more:false});
    merchant.getStoreGovernanceDetail.mockResolvedValueOnce(detail(item)).mockResolvedValue({...detail(item),review_revision:"b".repeat(64)});
    merchant.updateStoreQualification.mockRejectedValueOnce(new Error("保存结果未知，请重试")).mockRejectedValueOnce(new ApiRequestError("店铺资料已变化，请重新打开详情。",409,"STORE_GOVERNANCE_REVISION_CONFLICT",null)).mockResolvedValueOnce({});
    const user=userEvent.setup();render(<PlatformStoreReviewPage onBack={vi.fn()}/>);
    await user.click(await screen.findByRole("button",{name:/资质版本店铺/u}));
    await user.type(await screen.findByRole("textbox",{name:"核验依据"}),"本次资质核验依据");
    await user.click(screen.getByRole("button",{name:"保存资质"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("保存结果未知");
    await user.click(screen.getByRole("button",{name:"保存资质"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("重新打开详情");
    expect(screen.queryByRole("button",{name:"保存资质"})).not.toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:/资质版本店铺/u}));
    await user.type(await screen.findByRole("textbox",{name:"核验依据"}),"本次资质核验依据");
    await user.click(screen.getByRole("button",{name:"保存资质"}));
    expect(await screen.findByText("商家资质回执已确认，权威详情与治理记录已重读")).toBeInTheDocument();
    const calls=merchant.updateStoreQualification.mock.calls;
    expect(calls[0]?.[2]).toBe(calls[1]?.[2]);
    expect(calls[0]?.[3]).toBe("a".repeat(64));
    expect(calls[2]?.[2]).not.toBe(calls[1]?.[2]);
    expect(calls[2]?.[3]).toBe("b".repeat(64));
  });
  it("requires reopening changed details and sends the newly viewed revision with a new intent",async()=>{
    const item=queueItem("d1000000-0000-4000-8000-000000000001","版本测试店铺");
    merchant.listStoreApplications.mockResolvedValue({items:[item],next_cursor:null,has_more:false});
    merchant.listStoreGovernanceHistory.mockResolvedValue({items:[],next_cursor:null,has_more:false});
    merchant.getStoreGovernanceDetail.mockResolvedValueOnce(detail(item)).mockResolvedValueOnce({...detail(item),review_revision:"b".repeat(64)});
    merchant.reviewStoreApplication.mockRejectedValueOnce(new ApiRequestError("店铺资料已变化，请重新打开详情，核对后再操作。",409,"STORE_GOVERNANCE_REVISION_CONFLICT",null)).mockResolvedValueOnce({});
    const user=userEvent.setup();render(<PlatformStoreReviewPage onBack={vi.fn()}/>);
    await user.click(await screen.findByRole("button",{name:/版本测试店铺/u}));
    await user.type(await screen.findByRole("textbox",{name:"治理说明"}),"审核不通过原因");
    await user.click(screen.getByRole("button",{name:"退回修改"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("重新打开详情");
    expect(screen.queryByRole("button",{name:"退回修改"})).not.toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:/版本测试店铺/u}));
    await user.type(await screen.findByRole("textbox",{name:"治理说明"}),"重新核对后的原因");
    await user.click(screen.getByRole("button",{name:"退回修改"}));
    expect(await screen.findByText("店铺驳回回执已确认，权威队列已重读")).toBeInTheDocument();
    expect(merchant.reviewStoreApplication.mock.calls[0]?.[4]).toBe("a".repeat(64));
    expect(merchant.reviewStoreApplication.mock.calls[1]?.[4]).toBe("b".repeat(64));
    expect(merchant.reviewStoreApplication.mock.calls[0]?.[3]).not.toBe(merchant.reviewStoreApplication.mock.calls[1]?.[3]);
  });

  it("recovers both continuations, keeps private detail out of the queue, and reuses an ambiguous write intent",async()=>{
    const first=queueItem("d1000000-0000-4000-8000-000000000001","第一页店铺"),second=queueItem("d2000000-0000-4000-8000-000000000002","第二页店铺"),firstEvent=historyItem("d3000000-0000-4000-8000-000000000003",first.id),secondEvent=historyItem("d4000000-0000-4000-8000-000000000004",first.id,"reject");
    merchant.listStoreApplications.mockResolvedValueOnce({items:[first],next_cursor:"queue-cursor",has_more:true}).mockRejectedValueOnce(new Error("队列续页失败，Trace ID: queue-page")).mockResolvedValueOnce({items:[first,second],next_cursor:null,has_more:false}).mockResolvedValueOnce({items:[],next_cursor:null,has_more:false});
    merchant.getStoreGovernanceDetail.mockResolvedValue(detail(first));
    merchant.listStoreGovernanceHistory.mockResolvedValueOnce({items:[firstEvent],next_cursor:"history-cursor",has_more:true}).mockRejectedValueOnce(new Error("历史续页失败，Trace ID: history-page")).mockResolvedValueOnce({items:[firstEvent,secondEvent],next_cursor:null,has_more:false});
    merchant.reviewStoreApplication.mockRejectedValueOnce(new Error("提交结果未知，Trace ID: review-write")).mockResolvedValueOnce({});
    const user=userEvent.setup();render(<PlatformStoreReviewPage onBack={vi.fn()}/>);
    expect(await screen.findByText("第一页店铺")).toBeInTheDocument();expect(screen.queryByText("13800000000")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:"加载更多店铺"}));expect(await screen.findByText(/queue-page/u)).toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:"重试加载下一页"}));expect(await screen.findByText("第二页店铺")).toBeInTheDocument();expect(screen.getAllByText("第一页店铺")).toHaveLength(1);
    await user.click(screen.getByRole("button",{name:/第一页店铺/u}));expect(await screen.findByText(/13800000000/u)).toBeInTheDocument();expect(await screen.findByText(/治理记录测试/u)).toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:"加载更多治理记录"}));expect(await screen.findByText(/history-page/u)).toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:"重试加载后续记录"}));expect(screen.getAllByText(/治理记录测试/u)).toHaveLength(2);
    await user.type(screen.getByRole("textbox",{name:"治理说明"}),"资料不符合平台要求");await user.click(screen.getByRole("button",{name:"退回修改"}));expect(await screen.findByText(/review-write/u)).toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:"退回修改"}));expect(await screen.findByText("店铺驳回回执已确认，权威队列已重读")).toBeInTheDocument();expect(merchant.reviewStoreApplication).toHaveBeenCalledTimes(2);expect(merchant.reviewStoreApplication.mock.calls[0]?.[3]).toBe(merchant.reviewStoreApplication.mock.calls[1]?.[3]);
  });
});
