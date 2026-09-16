// @vitest-environment node
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { createPhoneRegistrationRoutes } from "../../server/api/routes/phone-registration-routes.ts";
import { registrationSmsAuthorization, createAliyunRegistrationSms } from "../../server/integrations/aliyun-registration-sms.ts";
import { createKeycloakPhoneRegistrar } from "../../server/integrations/keycloak-phone-registration.ts";
import { createRegistrationController } from "../../clients/phone-registration/controller.ts";
import { parseRegistration, registrationPath, type PhoneRegistrationAdapter } from "../../clients/phone-registration/contract.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";

const policy = { version: "2026-09-v1", termsUrl: "https://example.test/terms", privacyUrl: "https://example.test/privacy" };
function adapter(): PhoneRegistrationAdapter {
  return { domain: "consumer", availability: vi.fn(async () => ({ available: true as const, policy })),
    sms: vi.fn(async () => ({ challengeId: "a".repeat(43), expiresInSeconds: 300, resendAfterSeconds: 60 })),
    complete: vi.fn(async () => ({ registered: true as const, domain: "consumer" as const, next: "sign_in" as const })) };
}
describe("public phone registration boundaries", () => {
  it("mobile transport strips cookies and identity, forbids redirects and never recovers/replays registration", async () => {
    let count = 0;
    const session = {readAccessSession:vi.fn(async()=>null),recoverAccessSession:vi.fn(async()=>null)};
    const transport: typeof fetch = async (_url,init) => {
      count++;expect(init).toMatchObject({credentials:"omit",redirect:"error",cache:"no-store"});
      expect(new Headers(init?.headers).has("Authorization")).toBe(false);
      return Response.json({code:"UNAUTHORIZED",message:"synthetic"},{status:401});
    };
    const client=createMobileApiClient({configuration:{status:"configured",baseUrl:"https://api.example.test",timeoutMs:12000},metadata:{platform:"ios",version:"test"},sessionProvider:session,fetchImplementation:transport});
    await expect(client.request(registrationPath("consumer","sms"),{method:"POST",body:{phone:"13800138000"},auth:"none",replayPolicy:"never"})).rejects.toMatchObject({code:"UNAUTHORIZED"});
    expect(count).toBe(1);expect(session.readAccessSession).not.toHaveBeenCalled();expect(session.recoverAccessSession).not.toHaveBeenCalled();
    await expect(client.request(registrationPath("consumer","sms"),{method:"POST",auth:"required"})).rejects.toMatchObject({code:"REGISTRATION_REQUEST_INVALID"});expect(count).toBe(1);
  });
  it("has only two public domains and rejects false/cross-domain success", () => {
    expect(() => registrationPath("platform" as never, "sms")).toThrow();
    expect(() => parseRegistration({ registered: true, domain: "store", next: "sign_in" }, "consumer")).toThrow();
    expect(() => parseRegistration({ registered: false }, "consumer")).toThrow();
  });
  it("disabled runtime serves two unavailable forms, never a platform registration route", async () => {
    const route = createPhoneRegistrationRoutes({ service: null, send: (res,status,body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); } });
    const server = createServer((req,res) => { void route({ req,res,url: new URL(req.url!, "http://localhost") }).then(handled => { if (!handled) { res.writeHead(404); res.end(); } }); });
    await new Promise<void>(resolve => server.listen(0,"127.0.0.1",resolve));
    const address = server.address(); if (!address || typeof address === "string") throw Error("LISTEN_FAILED");
    try {
      for (const domain of ["consumer","store"]) {
        const base = `http://127.0.0.1:${address.port}/api/auth/registration/${domain}`;
        expect(await (await fetch(`${base}/availability`)).json()).toEqual({ available:false,policy:null });
        expect((await fetch(`${base}/sms`, { method:"POST" })).status).toBe(503);
        expect((await fetch(`${base}/complete`, { method:"POST" })).status).toBe(503);
      }
      for (const action of ["availability","sms","complete"]) expect((await fetch(`http://127.0.0.1:${address.port}/api/auth/registration/platform/${action}`, { method: action === "availability" ? "GET" : "POST" })).status).toBe(404);
    } finally { await new Promise<void>((resolve,reject) => server.close(error => error ? reject(error) : resolve())); }
  });
  it("validates form fields, agreement and phone-bound challenges before completing", async () => {
    const port = adapter(), form = createRegistrationController(port);
    await form.load(); form.set("phone","13800138000"); await form.send(); await form.send(); expect(port.sms).toHaveBeenCalledTimes(1);
    form.set("code","123456"); form.set("password","Password123456!"); form.set("confirmation","different");
    await form.submit(); expect(port.complete).not.toHaveBeenCalled();
    form.set("confirmation","Password123456!"); form.consent(true); await form.submit();
    expect(port.complete).toHaveBeenCalledTimes(1); expect(form.snapshot()).toMatchObject({ done:true,password:"",code:"",confirmation:"" });
  });
  it("active routes reject foreign origins, credentials, scope, malformed and oversized bodies before service calls", async () => {
    const request = vi.fn(async () => ({challengeId:"a".repeat(43),expiresInSeconds:300,resendAfterSeconds:60}));
    const route = createPhoneRegistrationRoutes({ service: {availability:()=>({available:true,policy}),request,register:async()=>({registered:true,domain:"consumer",next:"sign_in"} as const)},
      origins:["https://web.example.test"],networkIdentity:req=>req.socket.remoteAddress ?? "",send:(res,status,body)=>{res.writeHead(status,{"content-type":"application/json"});res.end(JSON.stringify(body));} });
    const server = createServer((req,res)=>{void route({req,res,url:new URL(req.url!,"http://localhost")}).then(handled=>{if(!handled){res.writeHead(404);res.end();}});});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));const address=server.address();if(!address||typeof address==="string")throw Error("LISTEN_FAILED");
    const url=`http://127.0.0.1:${address.port}/api/auth/registration/consumer/sms`;
    try {
      const rejectedHeaders: Record<string,string>[] = [{origin:"https://evil.example.test"},{authorization:"Bearer synthetic"},{cookie:"session=synthetic"},{"x-ido-identity-scope":"platform"}];
      for(const extra of rejectedHeaders) {
        expect((await fetch(url,{method:"POST",headers:{"content-type":"application/json",...extra},body:'{"phone":"13800138000"}'})).status).toBe(403);
      }
      for(const body of ["broken-json",JSON.stringify({phone:"a".repeat(9000)})]) expect((await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body})).status).toBe(400);
      expect(request).not.toHaveBeenCalled();
      expect((await fetch(url,{method:"POST",headers:{"content-type":"application/json",origin:"https://web.example.test"},body:'{"phone":"13800138000"}'})).status).toBe(200);
      expect(request).toHaveBeenCalledOnce();expect(request.mock.calls[0]).toEqual(["consumer",{phone:"13800138000"},"127.0.0.1"]);
      expect((await fetch(url.replace("consumer","platform"),{method:"POST"})).status).toBe(404);expect(request).toHaveBeenCalledOnce();
    } finally {await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
  });
  it("phone changes and expiry invalidate codes; unavailable service cannot send SMS", async () => {
    let now = 1_000_000; const port = adapter(), form = createRegistrationController(port, () => now);
    await form.load(); form.set("phone","13800138000"); await form.send(); form.set("phone","13900139000"); expect(form.snapshot().challenge).toBeNull();
    await form.send(); now += 301000; form.set("code","123456"); form.set("password","Password123456!"); form.set("confirmation","Password123456!"); form.consent(true);
    await form.submit(); expect(form.snapshot().fields.code).toBeTruthy(); expect(port.complete).not.toHaveBeenCalled();
    const off = adapter(); off.availability = async () => ({available:false,policy:null}); const disabled = createRegistrationController(off);
    await disabled.load(); disabled.set("phone","13800138000"); await disabled.send(); expect(off.sms).not.toHaveBeenCalled();
  });
  it("ignores responses arriving after background/unmount and clears all secrets", async () => {
    const port = adapter(); let finish!: (value: Awaited<ReturnType<PhoneRegistrationAdapter["sms"]>>) => void;
    port.sms = () => new Promise(resolve => { finish = resolve; }); const form = createRegistrationController(port);
    await form.load(); form.set("phone","13800138000"); form.set("password","Password123456!"); const sending = form.send(); form.pause();
    finish({challengeId:"a".repeat(43),expiresInSeconds:300,resendAfterSeconds:60}); await sending;
    expect(form.snapshot()).toMatchObject({password:"",code:"",challenge:null,busy:false,done:false});
  });
});
describe("SMS provider preparation without real messages", () => {
  it("matches Aliyun's published ACS3 signing vector", () => {
    const headers = { host:"ecs.cn-shanghai.aliyuncs.com", "x-acs-action":"RunInstances", "x-acs-version":"2014-05-26", "x-acs-date":"2023-10-26T10:22:32Z",
      "x-acs-signature-nonce":"3156853299f313e23d1673dc12e1703d", "x-acs-content-sha256":createHash("sha256").update("").digest("hex") };
    expect(registrationSmsAuthorization({keyId:"YourAccessKeyId",secret:"YourAccessKeySecret",headers,body:"",query:"ImageId=win2019_1809_x64_dtc_zh-cn_40G_alibase_20230811.vhd&RegionId=cn-shanghai"})).toContain("Signature=06563a9e1b43f5dfe96b81484da74bceab24a1d853912eee15083a6f0f3283c0");
  });
  it("keeps phone/code out of URLs, refuses redirects and never automatically resends", async () => {
    let calls = 0;
    const transport: typeof fetch = async (url,init) => {
      calls++; expect(String(url)).toBe("https://dysmsapi.aliyuncs.com/"); expect(init).toMatchObject({method:"POST",redirect:"error",credentials:"omit"});
      const body = new URLSearchParams(String(init?.body)); expect(body.get("PhoneNumbers")).toBe("13800138000"); expect(body.get("TemplateParam")).toBe('{"code":"123456"}');
      throw Error("simulated timeout with sensitive provider details");
    };
    const sms = createAliyunRegistrationSms({keyId:"SyntheticKeyId",secret:"SyntheticSecret12345",signName:"测试签名",templateCode:"SMS_123",transport});
    await expect(sms.sendVerificationCode({phone:"+8613800138000",code:"123456",expiresInSeconds:300})).rejects.toThrow("REGISTRATION_SMS_UNAVAILABLE"); expect(calls).toBe(1);
  });
});
describe("independent identity provisioning", () => {
  const realms = {consumer:{realm:"ido-app",clientId:"consumer-registration",clientSecret:"synthetic-consumer"},store:{realm:"ido-store",clientId:"store-registration",clientSecret:"synthetic-store"}};
  it("reconciles a lost create response without resetting a password or granting any role", async () => {
    let stored: Record<string, unknown> | null = null, creates = 0;
    const transport: typeof fetch = async (url,init) => {
      expect(init).toMatchObject({redirect:"error",credentials:"omit"});
      if (String(url).endsWith("/token")) { expect(String(init?.body)).toContain("grant_type=client_credentials"); return Response.json({access_token:"synthetic-token"}); }
      expect(String(url)).toContain("/admin/realms/ido-store/users");
      if (init?.method === "POST") { creates++; stored = { ...JSON.parse(String(init.body)),id:"11111111-1111-4111-8111-111111111111" }; throw Error("response lost"); }
      return Response.json(stored ? [stored] : []);
    };
    const registrar = createKeycloakPhoneRegistrar({baseUrl:"https://identity.example.test",realms,transport});
    const input = {domain:"store" as const,phone:"+8613800138000",password:"Password123456!",registrationId:"a".repeat(43)};
    await expect(registrar.ensure(input)).rejects.toThrow();
    expect(await registrar.ensure(input)).toEqual({subject:"11111111-1111-4111-8111-111111111111"}); expect(creates).toBe(1);
    expect(stored).toMatchObject({requiredActions:["CONFIGURE_TOTP"]}); expect(stored).not.toHaveProperty("realmRoles"); expect(stored).not.toHaveProperty("groups"); expect(stored).not.toHaveProperty("store_id");
    await expect(registrar.ensure({...input,registrationId:"b".repeat(43)})).rejects.toThrow(); expect(creates).toBe(1);
  });
  it("rejects platform/shared realms and credentials in the identity URL", () => {
    expect(() => createKeycloakPhoneRegistrar({baseUrl:"https://identity.example.test",realms:{...realms,consumer:{...realms.consumer,realm:"ido-platform"}}})).toThrow();
    expect(() => createKeycloakPhoneRegistrar({baseUrl:"https://secret:pw@identity.example.test",realms})).toThrow();
  });
});
