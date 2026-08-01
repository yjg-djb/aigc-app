import { cleanup,render,screen,waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";

const api=vi.hoisted(()=>({
  getAccountCenter:vi.fn(),updateAccountProfile:vi.fn(),updateAccountPreferences:vi.fn(),requestAccountDataExport:vi.fn(),downloadAccountDataExport:vi.fn(),requestAccountDeletion:vi.fn(),cancelAccountDeletion:vi.fn(),
}));
vi.mock("../../src/app/services/api/account",()=>api);
vi.mock("../../src/app/services/supabase",()=>({ uploadProfileAvatar:vi.fn(),deleteProfileAvatar:vi.fn() }));

import { AccountCenterPanel } from "../../src/app/components/AccountCenterPanel";

const center={
  profile:{ display_name:"原昵称",bio:"原简介",avatar_url:"https://example.com/avatar.png",avatar_object_path:null,version:3,account_status:"active" as const,updated_at:"2026-07-30T08:00:00.000Z" },
  preferences:{ auto_save_creations:true,publish_public_by_default:false,personalized_recommendations:true,analytics_consent:false,discoverable_profile:true,version:2,updated_at:"2026-07-30T08:00:00.000Z" },
  exports:[],deletion:null,
};
const identity={ displayName:"原昵称",email:"user@example.com",avatarUrl:"https://example.com/avatar.png",isDemo:true,role:"consumer" as const };

describe("AccountCenterPanel",()=>{
  beforeEach(()=>{
    Object.values(api).forEach(mock=>mock.mockReset());
    api.getAccountCenter.mockResolvedValue(center);
    api.updateAccountProfile.mockResolvedValue({ ...center.profile,display_name:"新昵称",version:4 });
    api.updateAccountPreferences.mockImplementation(async input=>({ ...input,version:3,updated_at:"2026-07-30T09:00:00.000Z" }));
    api.requestAccountDeletion.mockResolvedValue({ id:"11111111-1111-4111-8111-111111111111",status:"scheduled",version:1,requested_at:"2026-07-30T08:00:00.000Z",scheduled_for:"2026-08-06T08:00:00.000Z",cancelled_at:null });
  });
  afterEach(cleanup);

  it("loads versioned profile data and saves profile and privacy changes",async()=>{
    const user=userEvent.setup();const onIdentityChange=vi.fn();
    render(<AccountCenterPanel identity={identity} onIdentityChange={onIdentityChange}/>);
    expect(await screen.findByText("账号护照")).toBeInTheDocument();
    const name=screen.getByLabelText("昵称");await user.clear(name);await user.type(name,"新昵称");
    await user.click(screen.getByRole("button",{ name:"保存公开资料" }));
    await waitFor(()=>expect(api.updateAccountProfile).toHaveBeenCalledWith(expect.objectContaining({ expected_version:3,display_name:"新昵称" })));
    await user.click(screen.getByRole("button",{ name:/帮助改进产品/ }));
    await waitFor(()=>expect(api.updateAccountPreferences).toHaveBeenCalledWith(expect.objectContaining({ expected_version:2,analytics_consent:true })));
  });

  it("requires the explicit phrase before scheduling deletion",async()=>{
    const user=userEvent.setup();
    render(<AccountCenterPanel identity={identity} onIdentityChange={vi.fn()}/>);
    await screen.findByText("账号护照");await user.click(screen.getByRole("button",{ name:"了解并申请注销" }));
    const confirm=screen.getByRole("button",{ name:"确认排期" });expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText("输入注销账号确认"),"注销账号");await user.click(confirm);
    await waitFor(()=>expect(api.requestAccountDeletion).toHaveBeenCalledOnce());
    expect(await screen.findByText("注销已排期")).toBeInTheDocument();
  });
});
