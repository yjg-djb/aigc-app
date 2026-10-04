import type { TestFetch } from "../fixtures/fetch.ts";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { loadTencentSafetyConfiguration as loadAgentSafetyConfiguration } from "../../server/candidates/agent-safety-configuration.ts";
import { createTencentImageSafetyProvider, tencentImageSafetyHeaders } from "../../server/integrations/tencent-image-safety.ts";
import { safetyEnvironment, safetyPng, safetyTransport } from "../fixtures/agent-safety-review.ts";
const dataId = "a".repeat(64), signal = () => new AbortController().signal;

describe("Tencent IMS explicit candidate adapter", () => {
  it("captures configuration and signs an exact bytes request with UTC credentials and no user identifiers", async () => {
    const environment = safetyEnvironment(), configuration = loadAgentSafetyConfiguration(environment), h = safetyTransport();
    environment.AGENT_APP_REVIEW_SECRET_KEY = "changed";
    const provider = createTencentImageSafetyProvider(configuration, h.fetcher), result = await provider.review(dataId, safetyPng, signal());
    expect(result).toMatchObject({ decision: "allow", sha256: createHash("sha256").update(safetyPng).digest("hex"), policyVersion: "synthetic-safety-v1" });
    const options = h.fetcher.mock.calls[0]![1]!, body = JSON.parse(String(options.body));
    expect(body).toEqual({ BizType: "synthetic_test", DataId: dataId, FileContent: safetyPng.toString("base64"), Type: "IMAGE" });
    expect(options.redirect).toBe("error"); expect(options.credentials).toBe("omit");
    const headers = new Headers(options.headers); expect(headers.get("x-tc-action")).toBe("ImageModeration"); expect(headers.get("authorization")).toContain("SignedHeaders=content-type;host;x-tc-action");
    expect(tencentImageSafetyHeaders(configuration, "{}", 1551113065).Authorization).toContain("/2019-02-25/ims/tc3_request");
    // Independently computed with Python hashlib/hmac using the official API 3.0 canonical request specification.
    expect(tencentImageSafetyHeaders(configuration, "{}", 1551113065).Authorization).toContain("Signature=8ed4717a11660bd5e198215b98b3fdc3ebe4087560a5a0b2bdaa3187d0216870");
    expect(tencentImageSafetyHeaders({ ...configuration, sessionToken: "synthetic-token" }, "{}", 1551113065)["X-TC-Token"]).toBe("synthetic-token");
  });
  it.each([["Pass", "allow"], ["Review", "review"], ["Block", "block"]])("maps only the supplier's exact %s decision", async (input, expected) => {
    const h = safetyTransport(); h.controls.suggestion = input!;
    const result = await createTencentImageSafetyProvider(loadAgentSafetyConfiguration(safetyEnvironment()), h.fetcher).review(dataId, safetyPng, signal());
    expect(result.decision).toBe(expected);
  });
  it.each(["DataId", "BizType", "RequestId", "FileMD5", "Suggestion", "Error"])("rejects an invalid %s without echoing supplier details", async key => {
    const h = safetyTransport(); h.controls.mutate = value => ({ ...value, [key]: key === "RequestId" ? "" : "DO_NOT_LEAK" });
    const operation = createTencentImageSafetyProvider(loadAgentSafetyConfiguration(safetyEnvironment()), h.fetcher).review(dataId, safetyPng, signal());
    await expect(operation).rejects.toMatchObject({ code: "AI_SAFETY_RESPONSE_UNKNOWN" }); await expect(operation).rejects.not.toThrow("DO_NOT_LEAK"); expect(h.fetcher).toHaveBeenCalledOnce();
  });
  it("accepts the documented empty MD5 while retaining local SHA-256 and echoed request binding", async () => {
    const h = safetyTransport(); h.controls.mutate = value => ({ ...value, FileMD5: "" });
    expect((await createTencentImageSafetyProvider(loadAgentSafetyConfiguration(safetyEnvironment()), h.fetcher).review(dataId, safetyPng, signal())).decision).toBe("allow");
  });
  it.each(["http-error", "wrong-type", "invalid-json", "missing-response", "too-large", "chunked-too-large"])("rejects %s responses", async fault => {
    const fetcher = vi.fn<TestFetch>(async () => {
      if (fault === "http-error") return new Response("DO_NOT_LEAK", { status: 429 });
      if (fault === "wrong-type") return new Response("{}", { headers: { "content-type": "text/html" } });
      if (fault === "missing-response") return Response.json({ ok: true });
      return new Response(fault === "chunked-too-large" ? "a".repeat(1048577) : "invalid", { headers: { "content-type": "application/json", ...(fault === "too-large" ? { "content-length": "1048577" } : {}) } });
    });
    await expect(createTencentImageSafetyProvider(loadAgentSafetyConfiguration(safetyEnvironment()), fetcher).review(dataId, safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_RESPONSE_UNKNOWN" });
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("bounds hanging transports and observes cancellation without automatic retries", async () => {
    const fetcher = vi.fn<TestFetch>(() => new Promise(() => {}));
    const provider = createTencentImageSafetyProvider({ ...loadAgentSafetyConfiguration(safetyEnvironment()), timeoutMs: 30 }, fetcher);
    await expect(provider.review(dataId, safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_RESPONSE_UNKNOWN" }); expect(fetcher).toHaveBeenCalledOnce();
    fetcher.mockClear(); const controller = new AbortController(); controller.abort();
    await expect(provider.review(dataId, safetyPng, controller.signal)).rejects.toThrow(); expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([15, 7000001])("rejects %i bytes before an upstream request", async size => {
    const h = safetyTransport(); await expect(createTencentImageSafetyProvider(loadAgentSafetyConfiguration(safetyEnvironment()), h.fetcher).review(dataId, Buffer.alloc(size), signal())).rejects.toMatchObject({ code: "AI_SAFETY_IMAGE_SIZE_INVALID" });
    expect(h.fetcher).not.toHaveBeenCalled();
  });
  it.each([
    ["AGENT_APP_REVIEW_MODE", "true"], ["AGENT_APP_REVIEW_SECRET_KEY", ""], ["AGENT_APP_REVIEW_REGION", "unknown"], ["AGENT_APP_REVIEW_BIZ_TYPE", ""],
    ["AGENT_APP_REVIEW_POLICY_VERSION", "with space"], ["AGENT_APP_REVIEW_APPROVAL_REF", ""], ["AGENT_APP_REVIEW_TIMEOUT_MS", "0"],
    ["AGENT_APP_REVIEW_MAX_CALLS", "10001"], ["AGENT_APP_REVIEW_MAX_CALLS", "Infinity"], ["AGENT_APP_REVIEW_ACCEPTANCE_ID", "unknown"],
  ])("requires explicit valid %s", (key, value) => {
    expect(() => loadAgentSafetyConfiguration({ ...safetyEnvironment(), [key]: value })).toThrow();
  });
});
