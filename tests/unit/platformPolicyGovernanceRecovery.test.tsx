import { cleanup,render,screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";

const api=vi.hoisted(() => ({
  getPolicyGovernanceSummary:vi.fn(),
  listPolicyGovernanceResources:vi.fn(),
}));

vi.mock("../../src/app/services/api",async importOriginal => ({
  ...(await importOriginal()),
  getPolicyGovernanceSummary:api.getPolicyGovernanceSummary,
  listPolicyGovernanceResources:api.listPolicyGovernanceResources,
}));

import { PlatformPolicyGovernancePage } from "../../src/app/components/PlatformPolicyGovernancePage";

const checkedAt="2026-07-31T08:00:00.000Z";
const summary={checkedAt,activeBrands:2,pendingBrands:1,activeLicenses:1,expiringLicenses:0,activeRules:3};
function brand(id:string,name:string) {
  return {id,name,aliases:[],logo_url:null,owner_entity_name:"品牌权利主体",owner_store_id:"store-1",status:"active" as const,verification_note:null,created_at:checkedAt,updated_at:checkedAt};
}

afterEach(cleanup);

describe("platform policy governance recovery",() => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getPolicyGovernanceSummary.mockResolvedValue(summary);
    api.listPolicyGovernanceResources.mockResolvedValue({items:[brand("brand-1","IDO")],has_more:false,next_cursor:null,checked_at:checkedAt});
  });

  it("keeps the current collection usable when the independent summary request fails",async () => {
    api.getPolicyGovernanceSummary.mockRejectedValueOnce(new Error("summary unavailable"));
    render(<PlatformPolicyGovernancePage onBack={vi.fn()} presentationDemo={false} canManage={false}/>);
    expect(await screen.findByText("IDO")).toBeInTheDocument();
    expect(await screen.findByText(/治理汇总暂时无法载入/)).toBeInTheDocument();
    expect(screen.getByRole("button",{name:"重试汇总"})).toBeInTheDocument();
  });

  it("preserves a successful tab when another collection fails",async () => {
    api.listPolicyGovernanceResources.mockImplementation((collection:string) => collection === "licenses"
      ? Promise.reject(new Error("license unavailable"))
      : Promise.resolve({items:[brand("brand-1","IDO")],has_more:false,next_cursor:null,checked_at:checkedAt}));
    const user=userEvent.setup();
    render(<PlatformPolicyGovernancePage onBack={vi.fn()} presentationDemo={false} canManage={false}/>);
    expect(await screen.findByText("IDO")).toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:/IP 授权/}));
    expect(await screen.findByText(/当前治理列表暂时无法载入/)).toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:/品牌库/}));
    expect(await screen.findByText("IDO")).toBeInTheDocument();
  });

  it("appends a cursor page without replacing already loaded records",async () => {
    api.listPolicyGovernanceResources
      .mockResolvedValueOnce({items:[brand("brand-1","IDO")],has_more:true,next_cursor:"cursor-1",checked_at:checkedAt})
      .mockResolvedValueOnce({items:[brand("brand-2","ARC")],has_more:false,next_cursor:null,checked_at:checkedAt});
    const user=userEvent.setup();
    render(<PlatformPolicyGovernancePage onBack={vi.fn()} presentationDemo={false} canManage={false}/>);
    expect(await screen.findByText("IDO")).toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:"加载更多"}));
    expect(await screen.findByText("ARC")).toBeInTheDocument();
    expect(screen.getByText("IDO")).toBeInTheDocument();
    expect(api.listPolicyGovernanceResources).toHaveBeenLastCalledWith("brands",expect.objectContaining({cursor:"cursor-1",checkedAt}));
  });
});
