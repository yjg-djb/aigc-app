import { cleanup, fireEvent, render, screen, waitFor, act } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PhoneRegistrationForm } from "../src/features/account/PhoneRegistrationForm.tsx";
import type { PhoneRegistrationAdapter } from "../../../clients/phone-registration/contract.ts";
import { nativeEvents } from "./native-test-boundary.tsx";
vi.mock("../src/shared/api/mobileApi.ts",()=>({mobileApi:{request:vi.fn()}}));
afterEach(cleanup);
const port = (): PhoneRegistrationAdapter => ({domain:"consumer",availability:async()=>({available:true,policy:{version:"test",termsUrl:"https://example.test/terms",privacyUrl:"https://example.test/privacy"}}),
  sms:vi.fn(async()=>({challengeId:"a".repeat(43),expiresInSeconds:300,resendAfterSeconds:60})),complete:vi.fn(async()=>({registered:true,domain:"consumer",next:"sign_in"} as const))});
it("native form verifies agreement and reports registration without creating a session",async()=>{
  const adapter=port(), signIn=vi.fn();render(<PhoneRegistrationForm adapter={adapter} onSignIn={signIn}/>);
  await waitFor(()=>expect(screen.getByRole("button",{name:"获取验证码"}).hasAttribute("disabled")).toBe(false));
  for(const [label,value] of [["中国大陆手机号","13800138000"],["设置密码","Password123456!"],["确认密码","Password123456!"]])fireEvent.change(screen.getByLabelText(label!),{target:{value}});
  fireEvent.click(screen.getByRole("button",{name:"获取验证码"}));await screen.findByText("验证码已发送，5 分钟内有效。");
  fireEvent.change(screen.getByLabelText("短信验证码"),{target:{value:"123456"}});fireEvent.click(screen.getByRole("button",{name:/我已阅读并同意/u}));fireEvent.click(screen.getByRole("button",{name:"注册账号"}));
  await screen.findByText("注册成功，请使用该手机号登录。");expect(adapter.complete).toHaveBeenCalledOnce();
  expect(signIn).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("设置密码")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"去登录"}));expect(signIn).toHaveBeenCalledOnce();
});
it("backgrounding clears password/code and cancels the pending challenge",async()=>{
  const adapter=port();render(<PhoneRegistrationForm adapter={adapter}/>);
  await waitFor(()=>expect(screen.getByRole("button",{name:"获取验证码"}).hasAttribute("disabled")).toBe(false));
  fireEvent.change(screen.getByLabelText("设置密码"),{target:{value:"Password123456!"}});
  act(()=>nativeEvents.activity.forEach(listener=>listener("background")));
  expect((screen.getByLabelText("设置密码") as HTMLInputElement).value).toBe("");expect(adapter.complete).not.toHaveBeenCalled();
});
