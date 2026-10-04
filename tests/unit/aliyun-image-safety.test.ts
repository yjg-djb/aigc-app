// @vitest-environment node
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadAgentSafetyConfiguration } from "../../server/candidates/agent-safety-configuration.ts";
import { createAgentSafetyProvider } from "../../server/candidates/agent-safety-provider.ts";
import { aliyunRpcBody, greenWire } from "../../server/integrations/aliyun-green-wire.ts";
import { safetyHash } from "../../server/context/agent-safety-review.ts";
import { aliyunSafetyEnvironment, aliyunSafetyTransport } from "../fixtures/aliyun-image-safety.ts";
import { safetyPng } from "../fixtures/agent-safety-review.ts";
const dataId = "a".repeat(64), signal = () => new AbortController().signal;
describe("Aliyun Green private byte review", () => {
  it("binds the actual uploaded bytes and accepts the official nonLabel response without a confidence field", async () => {
    const h = aliyunSafetyTransport(), configuration = loadAgentSafetyConfiguration(aliyunSafetyEnvironment());
    const result = await createAgentSafetyProvider(configuration, h.fetcher).review(dataId, safetyPng, signal());
    expect(result).toEqual({ decision: "allow", sha256: safetyHash(safetyPng), reviewId: "synthetic-green-request-1", policyVersion: "ali-green-baseline-none-v1" });
    expect(h.calls).toEqual(["DescribeUploadToken", "upload", "ImageModeration"]); expect([...h.files.values()]).toEqual([safetyPng]);
    expect(h.moderations).toHaveBeenCalledTimes(1);
  });
  it.each([["none", "nonLabel_lib", "review"], ["low", "syntheticRisk", "review"], ["medium", "syntheticRisk", "review"], ["high", "syntheticRisk", "block"]])("maps %s/%s without bypassing review", async (risk, label, decision) => {
    const h = aliyunSafetyTransport(); Object.assign(h.controls, { risk, label });
    expect((await createAgentSafetyProvider(loadAgentSafetyConfiguration(aliyunSafetyEnvironment()), h.fetcher).review(dataId, safetyPng, signal())).decision).toBe(decision);
  });
  it.each([{ tokenEndpoint: "https://evil.invalid" }, { tokenEndpoint: "oss-cn-shenzhen.aliyuncs.com.evil.invalid" }, { prefix: "../outside/" }, { expiration: -1 }, { uploadStatus: 500 }, { tokenStatus: 403 },
    { temporaryAccessKeyId: "STS..syntheticKey" }, { temporaryAccessKeyId: "STS.syntheticKey/other" }, { temporaryAccessKeyId: "STS.syntheticKey,Signature=other" },
    { temporaryAccessKeyId: "STS.syntheticKey\r\nx-header:value" }, { temporaryToken: "" }])("stops before a paid moderation request for invalid upload %j", async change => {
    const h = aliyunSafetyTransport(); Object.assign(h.controls, change);
    await expect(createAgentSafetyProvider(loadAgentSafetyConfiguration(aliyunSafetyEnvironment()), h.fetcher).review(dataId, safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_RESPONSE_UNKNOWN" });
    expect(h.moderations).not.toHaveBeenCalled(); expect(h.calls.filter(value => value === "upload").length).toBeLessThanOrEqual(1);
  });
  it.each([{ dataId: "wrong" }, { risk: "unknown" }, { reviewStatus: 500 }, { loseReview: true }])("does not retry an unknown moderation result %j", async change => {
    const h = aliyunSafetyTransport(); Object.assign(h.controls, change);
    await expect(createAgentSafetyProvider(loadAgentSafetyConfiguration(aliyunSafetyEnvironment()), h.fetcher).review(dataId, safetyPng, signal())).rejects.toThrow();
    expect(h.moderations).toHaveBeenCalledTimes(1);
  });
  it("keeps the secret out of RPC fields and signs the exact body including STS", () => {
    const fields = new URLSearchParams(aliyunRpcBody({ accessKeyId: "syntheticKey", secretAccessKey: "syntheticSecret", sessionToken: "syntheticToken" }, "DescribeUploadToken", {}, new Date("2026-09-10T00:00:00Z"), "10000000-0000-4000-8000-000000000001"));
    const signature = fields.get("Signature"); fields.delete("Signature");
    const encoded = [...fields].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join("&");
    expect(signature).toBe(createHmac("sha1", "syntheticSecret&").update(`POST&%2F&${encodeURIComponent(encoded)}`).digest("base64"));
    expect(fields.get("SecurityToken")).toBe("syntheticToken"); expect(fields.toString()).not.toContain("syntheticSecret");
  });
  it("bounds response bodies and cancels even an uncooperative transport", async () => {
    await expect(greenWire(async () => new Response("x".repeat(1025)), "https://synthetic.invalid", {}, signal(), 1024)).rejects.toThrow();
    await expect(greenWire(() => new Promise(() => {}), "https://synthetic.invalid", {}, AbortSignal.timeout(10), 1024)).rejects.toThrow();
  });
  it("binds provider, approval and policy; rejects incomplete configuration without exposing secrets", () => {
    const env = aliyunSafetyEnvironment(), original = loadAgentSafetyConfiguration(env);
    expect(loadAgentSafetyConfiguration({ ...env, AGENT_APP_REVIEW_SECRET_KEY: "rotatedSyntheticSecret" }).scopeHash).toBe(original.scopeHash);
    expect(loadAgentSafetyConfiguration({ ...env, AGENT_APP_REVIEW_APPROVAL_REF: "changed-policy" }).scopeHash).not.toBe(original.scopeHash);
    for (const change of [{ AGENT_APP_REVIEW_SERVICE: "aigcCheck" }, { AGENT_APP_REVIEW_REGION: "cn-beijing" }, { AGENT_APP_REVIEW_MAX_CALLS: "10001" }, { AGENT_APP_REVIEW_BIZ_TYPE: "stale-tencent" }]) expect(() => loadAgentSafetyConfiguration({ ...env, ...change })).toThrow();
  });
});
