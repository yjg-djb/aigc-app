import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {ManagementAccounts} from "../../src/app/features/management/ManagementAccounts";
import {UserManagement} from "../../src/app/features/management/UserManagement";
const request=vi.hoisted(()=>vi.fn());
vi.mock("../../src/app/services/httpClient",()=>({apiRequest:request}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
const account={id:"11111111-1111-4111-8111-111111111111",display_name:"Independent store staff",identity_subject:"store-subject",status:"active",version:3,store_id:"22222222-2222-4222-8222-222222222222",store_name:"Bound shop",roles:[]};
it("store accounts never expose platform role upgrades and readers cannot modify accounts",async()=>{
 request.mockResolvedValue({items:[account],next_cursor:null});render(<ManagementAccounts domain="store" canManage={false}/>);
 expect(await screen.findByText(/Independent store staff/)).toBeTruthy();expect(screen.getByText(/Bound shop/)).toBeTruthy();
 expect(screen.queryByText("平台角色授权")).toBeNull();expect(screen.queryByRole("button",{name:"登记管理账号"})).toBeNull();expect(screen.queryByRole("button",{name:"停用账号"})).toBeNull();
});
it("registration is domain-specific and retry preserves the same intent",async()=>{
 request.mockImplementation(async(_path:string,init?:RequestInit)=>{if(init)throw new Error("Response lost");return{items:[],next_cursor:null};});render(<ManagementAccounts domain="store" canManage/>);
 await screen.findByText("尚未登记此类管理账号。");fireEvent.click(screen.getByRole("button",{name:"登记管理账号"}));
 fireEvent.change(screen.getByLabelText("管理账号名称"),{target:{value:"Store staff"}});fireEvent.change(screen.getByLabelText("独立身份账号编号（Subject）"),{target:{value:"store-subject"}});fireEvent.change(screen.getByLabelText("绑定店铺 ID"),{target:{value:account.store_id}});fireEvent.change(screen.getByLabelText("登记原因"),{target:{value:"Staff onboarding"}});
 fireEvent.click(screen.getByRole("button",{name:"保存账号登记"}));await screen.findByText("Response lost");fireEvent.click(screen.getByRole("button",{name:"保存账号登记"}));
 await waitFor(()=>expect(request.mock.calls.filter(c=>c[1])).toHaveLength(2));const calls=request.mock.calls.filter(c=>c[1]);expect(calls[0]![1].headers["Idempotency-Key"]).toBe(calls[1]![1].headers["Idempotency-Key"]);expect(JSON.parse(calls[1]![1].body)).toMatchObject({domain:"store",store_id:account.store_id});
});
it("suspension sends the displayed numeric account version",async()=>{
 request.mockImplementation(async(_path:string,init?:RequestInit)=>{if(init)throw new Error("Version changed");return{items:[account],next_cursor:null};});render(<ManagementAccounts domain="platform" canManage/>);
 await screen.findByText(/Independent store staff/);fireEvent.change(screen.getByLabelText("账号状态变更原因"),{target:{value:"Access revoked"}});fireEvent.click(screen.getByRole("button",{name:"停用账号"}));await screen.findByText("Version changed");
 const call=request.mock.calls.find(c=>c[1]?.method==="PATCH");expect(JSON.parse(call![1].body)).toMatchObject({status:"suspended",expected_version:3});
});
it("APP account management has no platform role editor",async()=>{
 request.mockResolvedValueOnce({items:[{id:account.id,display_name:"APP user",account_status:"active",management_version:1,created_at:new Date().toISOString()}],next_cursor:null,has_more:false});
 render(<UserManagement canManage canQuota/>);await screen.findByText("APP user");expect(screen.queryByText("平台角色授权")).toBeNull();
});
