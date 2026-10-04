import type { TestFetch } from "./fetch.ts";
import { createHash } from "node:crypto";
import { vi } from "vitest";

export function aliyunSafetyEnvironment(): Record<string, string> {
  return { AGENT_APP_REVIEW_MODE: "aliyun-green", AGENT_APP_REVIEW_SECRET_ID: "syntheticGreenKey", AGENT_APP_REVIEW_SECRET_KEY: "syntheticGreenSecret",
    AGENT_APP_REVIEW_REGION: "cn-shenzhen", AGENT_APP_REVIEW_SERVICE: "baselineCheck", AGENT_APP_REVIEW_POLICY_VERSION: "ali-green-baseline-none-v1",
    AGENT_APP_REVIEW_APPROVAL_REF: "synthetic-green-policy", AGENT_APP_REVIEW_ACCEPTANCE_ID: "0".repeat(64), AGENT_APP_REVIEW_TIMEOUT_MS: "30000", AGENT_APP_REVIEW_MAX_CALLS: "20" };
}
export function aliyunSafetyTransport() {
  const files = new Map<string, Buffer>(), calls: string[] = [];
  const controls = { risk: "none", label: "nonLabel", dataId: "", tokenEndpoint: "oss-cn-shenzhen.aliyuncs.com", prefix: "synthetic/upload/", expiration: 3600,
    uploadStatus: 200, reviewStatus: 200, tokenStatus: 200, loseReview: false, temporaryAccessKeyId: "STS.syntheticTemporaryKey", temporaryToken: "syntheticTemporaryToken" };
  const moderations = vi.fn();
  const fetcher = vi.fn<TestFetch>(async (address, init) => {
    if (init?.redirect !== "error") throw Error("REDIRECT_POLICY_REQUIRED");
    const url = new URL(String(address));
    if (url.origin === "https://synthetic-green-temp.oss-cn-shenzhen.aliyuncs.com") {
      calls.push("upload");
      if (init?.method !== "PUT" || !Buffer.isBuffer(init.body)) throw Error("INVALID_SYNTHETIC_UPLOAD");
      const headers = new Headers(init.headers);
      if (headers.get("content-md5") !== createHash("md5").update(init.body).digest("base64") || !headers.get("authorization")?.startsWith("OSS4-HMAC-SHA256 ") || !headers.has("x-oss-security-token")) throw Error("UNSIGNED_UPLOAD");
      files.set(url.pathname.slice(1), Buffer.from(init.body));
      return new Response(null, { status: controls.uploadStatus });
    }
    if (url.href !== "https://green-cip.cn-shenzhen.aliyuncs.com/" || init?.method !== "POST" || typeof init.body !== "string") throw Error("UNEXPECTED_GREEN_REQUEST");
    const body = new URLSearchParams(init.body), action = body.get("Action"); calls.push(action ?? "missing");
    if (!body.get("Signature") || body.get("Version") !== "2022-03-02" || body.get("AccessKeyId") !== "syntheticGreenKey") throw Error("UNSIGNED_RPC");
    if (action === "DescribeUploadToken") return Response.json({ Code: 200, Data: { AccessKeyId: controls.temporaryAccessKeyId, AccessKeySecret: "syntheticTemporarySecret", SecurityToken: controls.temporaryToken,
      BucketName: "synthetic-green-temp", FileNamePrefix: controls.prefix, OssInternetEndPoint: controls.tokenEndpoint, Expiration: Math.floor(Date.now() / 1000) + controls.expiration } }, { status: controls.tokenStatus });
    if (action !== "ImageModeration" || body.get("Service") !== "baselineCheck") throw Error("UNEXPECTED_PAID_ACTION");
    moderations();
    const params = JSON.parse(body.get("ServiceParameters")!) as Record<string, string>;
    if (Object.keys(params).sort().join() !== "dataId,ossBucketName,ossObjectName" || params.ossBucketName !== "synthetic-green-temp" || !files.has(params.ossObjectName!)) throw Error("UNBOUND_REVIEW_CONTENT");
    if (controls.loseReview) throw Error("SYNTHETIC_REVIEW_RESPONSE_LOST");
    return Response.json({ Code: 200, RequestId: `synthetic-green-request-${moderations.mock.calls.length}`, Data: { DataId: controls.dataId || params.dataId, RiskLevel: controls.risk,
      Result: [{ Label: controls.label, ...(controls.label === "nonLabel" ? {} : { Confidence: 90 }) }] } }, { status: controls.reviewStatus });
  });
  return { fetcher, files, controls, calls, moderations };
}
