import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UserManagement } from "../../src/app/features/management/UserManagement";
const request=vi.hoisted(()=>vi.fn());
vi.mock("../../src/app/services/httpClient",()=>({apiRequest:request}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
const user={id:"11111111-1111-4111-8111-111111111111",display_name:"Untouched APP user",account_status:"active",management_version:1,created_at:"2026-11-10T00:00:00Z"};
const quota={available_credits:100,reserved_credits:0,lifetime_charged_credits:0,daily_limit:20,active_limit:3,quota_version:1,cycle_ends_at:"2027-01-01T00:00:00Z",daily_used:0,active_count:0};
async function open(canQuota=true,status="active"){
 request.mockImplementation(async(path:string,init?:RequestInit)=>{
  if(init?.method==="PATCH")return{replayed:false};
  return path.includes("?query=")?{items:[user],has_more:false,next_cursor:null}:{user:{...user,account_status:status},quota:status==="deleted"?null:quota,deletion:null,platform_roles:[]};
 });
 render(<UserManagement canManage canQuota={canQuota}/>);
 fireEvent.click(await screen.findByRole("button",{name:/Untouched APP user/}));
 await screen.findByText("AI 次数与积分");
}
it("makes a provisioned historical account directly editable with audited versioned intent",async()=>{
 await open();expect(screen.getByText("可用付费积分：100")).toBeTruthy();
 expect(screen.getByLabelText("旧积分模式每日逻辑任务上限")).toHaveValue(20);
 fireEvent.change(screen.getByLabelText("本次操作原因（至少 4 个字符）"),{target:{value:"测试账号续期"}});
 fireEvent.change(screen.getByLabelText("可用付费积分增减（0 表示不调整余额）"),{target:{value:"20"}});
 fireEvent.click(screen.getByRole("button",{name:"保存额度规则"}));
 await waitFor(()=>expect(request.mock.calls.some(c=>c[1]?.method==="PATCH")).toBe(true));
 const call=request.mock.calls.find(c=>c[1]?.method==="PATCH")!;
 const body=JSON.parse(call[1].body);
 expect(body).toMatchObject({action:"quota",expected_version:1,credit_delta:20,daily_limit:20,active_limit:3,reason:"测试账号续期"});
 expect(call[1].headers["Idempotency-Key"]).toBe(body.idempotency_key);
 await waitFor(()=>expect(screen.getByLabelText("本次操作原因（至少 4 个字符）")).toHaveValue(""));
});
it("keeps quota information readable without granting edit controls to a reader",async()=>{
 await open(false);expect(screen.getByText("可用付费积分：100")).toBeTruthy();expect(screen.queryByRole("button",{name:"保存额度规则"})).toBeNull();
});
it("explains a terminal account without suggesting it can be initialized again",async()=>{
 await open(true,"deleted");expect(screen.getByText("账号已进入注销处理，不再建立 AI 额度。")).toBeTruthy();expect(screen.queryByRole("button",{name:"保存额度规则"})).toBeNull();
});
