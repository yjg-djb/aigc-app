import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const session = vi.hoisted(() => ({ signInWithNativeChallenge: vi.fn() }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => session }));
import { ConnectedPhoneSignInPanel } from "../spikes/first-party-phone-auth/src/ConnectedPhoneSignInPanel";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const configuration = { issuer: "https://identity.example/realms/ido", endpoint: "https://identity.example/realms/ido/ido-native-public/challenge", clientId: "ido-mobile" };
const reply = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
function start() {
  const view = render(<ConnectedPhoneSignInPanel configuration={configuration} />);
  fireEvent.change(view.getByLabelText("手机号"), { target: { value: "13800138000" } });
  fireEvent.change(view.getByLabelText("密码"), { target: { value: "synthetic-password" } });
  fireEvent.click(view.getByRole("button", { name: "登录", exact: true }));
  return view;
}
it("hands the final code to the existing session owner and waits for account verification", async () => {
  const transport = vi.fn(async () => reply(200, { authorization_code: "synthetic-code" })); vi.stubGlobal("fetch", transport);
  let verified!: () => void;
  session.signInWithNativeChallenge.mockImplementation(async authorize => { expect(await authorize("A".repeat(43))).toBe("synthetic-code"); await new Promise<void>(resolve => { verified = resolve; }); });
  const view = start(); await waitFor(() => expect(verified).toBeTypeOf("function"));
  expect(view.getByRole("button", { name: "正在处理…" })).toBeDefined();
  verified(); await waitFor(() => expect(view.getByRole("button", { name: "登录", exact: true })).toBeDefined());
  expect(new URLSearchParams(transport.mock.calls[0]?.[1]?.body).get("client_id")).toBe("ido-mobile");
});
it("requires the second factor before returning an authorization code", async () => {
  const transport = vi.fn().mockResolvedValueOnce(reply(403, { error: "insufficient_authorization", challenge: "totp", auth_session: "B".repeat(43), expires_in: 300 }))
    .mockResolvedValueOnce(reply(200, { authorization_code: "synthetic-final-code" })); vi.stubGlobal("fetch", transport);
  let finalCode: string | undefined;
  session.signInWithNativeChallenge.mockImplementation(async authorize => { finalCode = await authorize("A".repeat(43)); });
  const view = start(); await waitFor(() => expect(view.getByLabelText("身份验证器验证码")).toBeDefined());
  expect(finalCode).toBeUndefined();
  fireEvent.change(view.getByLabelText("身份验证器验证码"), { target: { value: "123456" } });
  fireEvent.click(view.getByRole("button", { name: "验证并登录" }));
  await waitFor(() => expect(finalCode).toBe("synthetic-final-code"));
  const form = new URLSearchParams(transport.mock.calls[1][1].body); expect(form.get("password")).toBeNull(); expect(form.get("otp")).toBe("123456");
});
