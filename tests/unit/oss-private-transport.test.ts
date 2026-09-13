import { describe, expect, it } from "vitest";
import { createOssTransport, ossOrigin, ossXml, signOssRequest } from "../../server/engines/oss-private-transport.ts";

const credentials = { accessKeyId: "syntheticAccessKey", secretAccessKey: "yourAccessKeySecret" };
const configuration = { region: "cn-shenzhen", bucket: "synthetic-private", internal: true, credentials, timeoutMs: 50 };

describe("native OSS transport", () => {
  it("signs STS-prefixed AccessKeys with the required session token and rejects credential/header separators", () => {
    const request = { method: "PUT" as const, bucket: "synthetic-private", key: "upload/image.png", region: "cn-shenzhen",
      now: new Date("2026-09-10T00:00:00Z"), headers: { "content-type": "image/png" } };
    const temporary = { accessKeyId: "STS.syntheticTemporaryKey", secretAccessKey: "syntheticTemporarySecret", sessionToken: "syntheticToken" };
    const signed = signOssRequest({ ...request, credentials: temporary });
    expect(signed.authorization).toContain("Credential=STS.syntheticTemporaryKey/20260910/cn-shenzhen/oss/aliyun_v4_request,");
    expect(signed["x-oss-security-token"]).toBe("syntheticToken");
    expect(signed.authorization).not.toContain(temporary.secretAccessKey);
    expect(signOssRequest({ ...request, credentials: { ...temporary, sessionToken: "differentSyntheticToken" } }).authorization).not.toBe(signed.authorization);
    expect(() => signOssRequest({ ...request, credentials: { ...temporary, sessionToken: undefined } })).toThrow();
    for (const accessKeyId of ["STS..synthetic", "STS.synthetic/other", "STS.synthetic,Signature=other", "STS.synthetic\r\nx-header:value"])
      expect(() => signOssRequest({ ...request, credentials: { ...temporary, accessKeyId } })).toThrow();
  });
  it("matches the official Python SDK V4 vector including encoded paths and subresources", () => {
    // aliyun/alibabacloud-oss-python-sdk-v2/tests/unit/signer/test_v4.py: test_auth_header
    const headers = signOssRequest({ method: "PUT", bucket: "bucket", key: "1234+-/123/1.txt", region: "cn-hangzhou", credentials: { accessKeyId: "ak", secretAccessKey: "sk" },
      query: "%2Bparam1=value3&%2Bparam2&%7Cparam1=value4&%7Cparam2&param1=value1&param2", now: new Date(1702743657 * 1000),
      headers: { "x-oss-head1": "value", "content-type": "text/plain" } });
    expect(headers.authorization).toBe("OSS4-HMAC-SHA256 Credential=ak/20231216/cn-hangzhou/oss/aliyun_v4_request,Signature=e21d18daa82167720f9b1047ae7e7f1ce7cb77a31e8203a7d5f4624fa0284afe");
    expect(headers.authorization).not.toContain(credentials.secretAccessKey);
  });
  it("derives only the owned region's HTTPS virtual-host endpoint", () => {
    expect(ossOrigin(configuration)).toBe("https://synthetic-private.oss-cn-shenzhen-internal.aliyuncs.com");
    expect(ossOrigin({ ...configuration, internal: false })).toBe("https://synthetic-private.oss-cn-shenzhen.aliyuncs.com");
    for (const bucket of ["a", "../secret", "foo.evil", "a/b", "UPPERCASE"]) expect(() => ossOrigin({ ...configuration, bucket })).toThrow();
    expect(() => ossOrigin({ ...configuration, region: "cn-shenzhen.evil.invalid" })).toThrow();
  });
  it("keeps booleans and owner identifiers as exact metadata strings", () => {
    expect(ossXml(Buffer.from("<BucketInfo><Bucket><Owner><ID>1234567890123456</ID></Owner><BlockPublicAccess>true</BlockPublicAccess></Bucket></BucketInfo>"))).toEqual({ BucketInfo: { Bucket: { Owner: { ID: "1234567890123456" }, BlockPublicAccess: "true" } } });
    for (const xml of ["<!DOCTYPE a [<!ENTITY x 'anything'>]><a>&x;</a>", "<a><![CDATA[hidden]]></a>", "x".repeat(65537)]) expect(() => ossXml(Buffer.from(xml))).toThrow();
  });
  it("sends one signed request with exact subresource and no redirection", async () => {
    let calls = 0;
    const client = createOssTransport(configuration, async (url, init) => {
      calls++; expect(url).toBe("https://synthetic-private.oss-cn-shenzhen-internal.aliyuncs.com/?bucketInfo");
      expect(init?.redirect).toBe("error");
      expect(new Headers(init?.headers).get("authorization")).toContain("OSS4-HMAC-SHA256");
      return new Response("<BucketInfo/>", { status: 200 });
    });
    expect((await client({ method: "GET", query: "bucketInfo", maxBytes: 65536, signal: new AbortController().signal })).status).toBe(200);
    expect(calls).toBe(1);
  });
  it("bounds incomplete bodies and never retries failed writes", async () => {
    let calls = 0, cancelled = false;
    const client = createOssTransport(configuration, async () => {
      calls++;
      return new Response(new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(32)); }, cancel() { cancelled = true; } }), { status: 200 });
    });
    await expect(client({ method: "GET", query: "bucketInfo", maxBytes: 16, signal: new AbortController().signal })).rejects.toMatchObject({ code: "AI_OSS_REQUEST_FAILED" });
    expect(calls).toBe(1); expect(cancelled).toBe(true);
    const failing = createOssTransport(configuration, async () => { calls++; throw Error("synthetic secret failure"); });
    await expect(failing({ method: "PUT", key: `ai-private-results/${"a".repeat(36)}/${"b".repeat(36)}/${"c".repeat(64)}.png`, body: new Uint8Array(1), maxBytes: 65536, signal: new AbortController().signal })).rejects.toMatchObject({ code: "AI_OSS_REQUEST_FAILED" });
    expect(calls).toBe(2);
  });
  it("has a deadline even when an injected transport ignores cancellation", async () => {
    const client = createOssTransport({ ...configuration, timeoutMs: 10 }, () => new Promise(() => {}));
    await expect(client({ method: "GET", query: "bucketInfo", maxBytes: 65536, signal: new AbortController().signal })).rejects.toMatchObject({ code: "AI_OSS_REQUEST_FAILED" });
  });
});
