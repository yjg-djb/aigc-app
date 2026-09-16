import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PhoneRegistrationForm } from "../../src/app/features/auth/PhoneRegistrationForm";
import type { PhoneRegistrationAdapter } from "../../clients/phone-registration/contract.ts";
import { createWebPhoneRegistration } from "../../src/app/services/phoneRegistration";
afterEach(()=>{cleanup();vi.unstubAllGlobals();window.history.replaceState({},"","/");});
it("public Web requests never inherit the management scope, token or cookies",async()=>{
  window.history.replaceState({},"","/manage/store/register");
  const transport=vi.fn(async()=>Response.json({available:false,policy:null}));vi.stubGlobal("fetch",transport);
  await createWebPhoneRegistration("store").availability(new AbortController().signal);
  expect(transport).toHaveBeenCalledWith(expect.stringContaining("/api/auth/registration/store/availability"),expect.objectContaining({credentials:"omit",redirect:"error",headers:{"Content-Type":"application/json"}}));
});
function adapter(available: boolean): PhoneRegistrationAdapter {
  return { domain:"store",availability:async () => available ? {available:true,policy:{version:"test",termsUrl:"https://example.test/terms",privacyUrl:"https://example.test/privacy"}} : {available:false,policy:null},
    sms:vi.fn(async()=>({challengeId:"a".repeat(43),expiresInSeconds:300,resendAfterSeconds:60})),
    complete:vi.fn(async()=>({registered:true,domain:"store",next:"store_authorization_required"} as const)) };
}
it("shows the real unavailable state with a working return, never sends SMS",async()=>{
  const port=adapter(false),back=vi.fn(); render(<PhoneRegistrationForm domain="store" adapter={port} onBack={back}/>);
  await screen.findByText(/短信注册暂未开放/u);
  expect(screen.queryByRole("button",{name:"获取验证码"})).not.toBeInTheDocument(); expect(screen.queryByLabelText("设置密码")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"返回登录"})); expect(back).toHaveBeenCalledOnce(); expect(port.sms).not.toHaveBeenCalled();
});
it("requires agreement and matching password, then explains pending shop authorization",async()=>{
  const port=adapter(true);render(<PhoneRegistrationForm domain="store" adapter={port} onBack={()=>{}}/>);
  await waitFor(()=>expect(screen.getByLabelText("中国大陆手机号")).toBeEnabled());
  fireEvent.change(screen.getByLabelText("中国大陆手机号"),{target:{value:"13800138000"}});
  fireEvent.click(screen.getByRole("button",{name:"获取验证码"})); await screen.findByText("验证码已发送，5 分钟内有效。");
  fireEvent.change(screen.getByLabelText("短信验证码"),{target:{value:"123456"}});
  fireEvent.change(screen.getByLabelText("设置密码"),{target:{value:"Password123456!"}});
  fireEvent.change(screen.getByLabelText("确认密码"),{target:{value:"Password123456!"}});
  fireEvent.click(screen.getByRole("button",{name:"注册账号"})); expect(await screen.findByRole("alert")).toHaveFocus();expect(port.complete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox"));fireEvent.click(screen.getByRole("button",{name:"注册账号"}));
  expect(await screen.findByText(/店铺权限尚未开通/u)).toBeInTheDocument();expect(port.complete).toHaveBeenCalledOnce();expect(screen.queryByLabelText("设置密码")).not.toBeInTheDocument();
});
it("embeds without a second heading and returns the current phone while clearing secrets on exit", async () => {
  const port = adapter(true), back = vi.fn(); const view = render(<PhoneRegistrationForm domain="store" adapter={port} embedded initialPhone="13800138000" onBack={back} />);
  await waitFor(() => expect(screen.getByLabelText("中国大陆手机号")).toBeEnabled());
  expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  expect(screen.getByLabelText("中国大陆手机号")).toHaveValue("13800138000");
  fireEvent.change(screen.getByLabelText("设置密码"), { target: { value: "Password123456!" } });
  fireEvent.click(screen.getByRole("button", { name: "返回登录" }));
  expect(back).toHaveBeenCalledWith("13800138000");
  view.unmount(); expect(port.complete).not.toHaveBeenCalled();
});
