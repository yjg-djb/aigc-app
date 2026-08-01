import { cleanup,render,screen,waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";

const api=vi.hoisted(() => ({
  armPlatformTakeoverPlan:vi.fn(),changePlatformRole:vi.fn(),listPlatformRoleAssignments:vi.fn(),
  listPlatformTakeoverPlans:vi.fn(),revokePlatformTakeoverPlan:vi.fn(),
}));
vi.mock("../../src/app/services/api",() => api);

import { PlatformRoleManagementPage } from "../../src/app/components/PlatformRoleManagementPage";

const checkedAt="2026-07-31T14:00:00.000Z";
function assignment(index:number,overrides={}) {
  return {
    id:`role-page-${index}`,user_id:`user-page-${index}`,role:"catalog_reviewer" as const,status:"active" as const,
    reason:"商品审核轮班",expires_at:"2026-12-31T15:59:59.000Z",
    created_at:new Date(Date.UTC(2026,6,31,12)-index * 60_000).toISOString(),profiles:{ display_name:`分页审核员 ${index}` },...overrides,
  };
}
function takeover(index:number,overrides={}) {
  return {
    id:`takeover-page-${index}`,candidate_user_id:`candidate-page-${index}`,status:"armed" as const,
    token_last4:`A0${index}z`.slice(-4),reason:"平台主管理负责人不可用时受控接管",
    expires_at:"2026-12-31T15:59:59.000Z",created_at:new Date(Date.UTC(2026,6,31,12)-index * 60_000).toISOString(),
    profiles:{ display_name:`备用管理员 ${index}` },...overrides,
  };
}

afterEach(cleanup);

describe("platform role-management stable pagination",() => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listPlatformTakeoverPlans.mockResolvedValue({ items:[],has_more:false,next_cursor:null,checked_at:checkedAt });
    api.listPlatformRoleAssignments.mockImplementation(async options => {
      if (options.scope === "expired") return {
        items:[assignment(99,{ expires_at:"2026-07-30T08:00:00.000Z",profiles:{ display_name:"已到期审核员" } })],
        has_more:false,next_cursor:null,checked_at:checkedAt,
      };
      if (options.cursor === "roles-cursor-20" && options.checkedAt === checkedAt) return {
        items:[assignment(21)],has_more:false,next_cursor:null,checked_at:checkedAt,
      };
      return {
        items:Array.from({ length:20 },(_,index) => assignment(index + 1)),
        has_more:true,next_cursor:"roles-cursor-20",checked_at:checkedAt,
      };
    });
  });

  it("loads bounded pages and drops the prior cursor when the status scope changes",async () => {
    const user=userEvent.setup();
    render(<PlatformRoleManagementPage onBack={vi.fn()} presentationDemo={false}/>);

    expect(await screen.findByText("分页审核员 20")).toBeInTheDocument();
    expect(screen.queryByText("分页审核员 21")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button",{ name:"加载更多管理员授权（已显示 20）" }));
    expect(await screen.findByText("分页审核员 21")).toBeInTheDocument();
    expect(api.listPlatformRoleAssignments).toHaveBeenCalledWith({
      scope:"all",cursor:"roles-cursor-20",checkedAt,limit:20,
    });

    await user.click(screen.getByRole("button",{ name:"已到期" }));
    expect(await screen.findByText("已到期审核员")).toBeInTheDocument();
    await waitFor(() => expect(api.listPlatformRoleAssignments).toHaveBeenLastCalledWith({ scope:"expired",limit:20 }));
  });

  it("keeps role data usable when the takeover read fails independently",async () => {
    api.listPlatformTakeoverPlans.mockRejectedValueOnce(new Error("takeover read unavailable"));
    const user=userEvent.setup();
    render(<PlatformRoleManagementPage onBack={vi.fn()} presentationDemo={false}/>);

    expect(await screen.findByText("分页审核员 1")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button",{ name:"备用接管" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("无法读取备用接管计划");
    await user.click(screen.getByRole("button",{ name:"角色授权" }));
    expect(screen.getByText("分页审核员 1")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("loads stable takeover pages and resets the cursor when lifecycle scope changes",async () => {
    api.listPlatformTakeoverPlans.mockImplementation(async options => {
      if (options.scope === "expired") return {
        items:[takeover(99,{ expires_at:"2026-07-30T08:00:00.000Z",profiles:{ display_name:"已过期备用管理员" } })],
        has_more:false,next_cursor:null,checked_at:checkedAt,
      };
      if (options.cursor === "takeover-cursor-20" && options.checkedAt === checkedAt) return {
        items:[takeover(21)],has_more:false,next_cursor:null,checked_at:checkedAt,
      };
      return {
        items:Array.from({ length:20 },(_,index) => takeover(index + 1)),
        has_more:true,next_cursor:"takeover-cursor-20",checked_at:checkedAt,
      };
    });
    const user=userEvent.setup();
    render(<PlatformRoleManagementPage onBack={vi.fn()} presentationDemo={false}/>);

    await user.click(await screen.findByRole("button",{ name:"备用接管" }));
    expect(await screen.findByText("备用管理员 20")).toBeInTheDocument();
    await user.click(screen.getByRole("button",{ name:"加载更多接管计划（已显示 20）" }));
    expect(await screen.findByText("备用管理员 21")).toBeInTheDocument();
    expect(api.listPlatformTakeoverPlans).toHaveBeenCalledWith({
      scope:"all",cursor:"takeover-cursor-20",checkedAt,limit:20,
    });

    await user.click(screen.getByRole("button",{ name:"已过期" }));
    expect(await screen.findByText("已过期备用管理员")).toBeInTheDocument();
    await waitFor(() => expect(api.listPlatformTakeoverPlans).toHaveBeenLastCalledWith({ scope:"expired",limit:20 }));
  });
});
