import { createHash, randomUUID } from "node:crypto";
import { isUint8Array } from "node:util/types";
import { safetyError, safetyHash, type SafetyReviewProvider } from "../context/agent-safety-review.ts";
import { signOssRequest, type OssCredentials } from "../engines/oss-private-transport.ts";
import { aliyunRpcBody, greenRecord, greenWire } from "./aliyun-green-wire.ts";

export interface AliyunImageSafetyConfiguration {
  readonly provider: "aliyun-green"; readonly credentials: OssCredentials; readonly region: "cn-shenzhen";
  readonly service: "baselineCheck"; readonly policyVersion: string; readonly scopeHash: string; readonly timeoutMs: number;
}
const endpoint = "https://green-cip.cn-shenzhen.aliyuncs.com/";
const invalid = () => safetyError("AI_SAFETY_RESPONSE_UNKNOWN");
const required = (value: unknown, pattern: RegExp): string => { if (typeof value !== "string" || !pattern.test(value)) throw invalid(); return value; };
function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { mime: "image/png", extension: "png" };
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return { mime: "image/jpeg", extension: "jpg" };
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return { mime: "image/webp", extension: "webp" };
  throw invalid();
}

/** Uploads exact bytes to Green's temporary bucket, then sends one moderation POST. No account-wide OSS role. */
export function createAliyunImageSafetyProvider(input: AliyunImageSafetyConfiguration, fetcher: typeof fetch = fetch): SafetyReviewProvider {
  const configuration = Object.freeze({ ...input, credentials: Object.freeze({ ...input.credentials }) });
  if (configuration.provider !== "aliyun-green" || configuration.region !== "cn-shenzhen" || configuration.service !== "baselineCheck" ||
    !Number.isSafeInteger(configuration.timeoutMs) || configuration.timeoutMs < 1000 || configuration.timeoutMs > 30000) throw invalid();
  return { scopeHash: configuration.scopeHash, policyVersion: configuration.policyVersion,
    async review(dataId, received, external) {
      external.throwIfAborted();
      if (!/^[a-f0-9]{64}$/u.test(dataId) || !isUint8Array(received) || received.byteLength < 16 || received.byteLength > 7000000) throw invalid();
      const bytes = Buffer.from(received), type = imageType(bytes), sha256 = safetyHash(bytes);
      const controller = new AbortController(), signal = AbortSignal.any([external, controller.signal]);
      const timer = setTimeout(() => controller.abort(), configuration.timeoutMs);
      const rpc = async (action: "DescribeUploadToken" | "ImageModeration", parameters: Readonly<Record<string, string>>) => {
        signal.throwIfAborted();
        const response = await greenWire(fetcher, endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-acs-action": action, "x-acs-version": "2022-03-02" },
          body: aliyunRpcBody(configuration.credentials, action, parameters) }, signal, 1048576);
        if (response.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") throw invalid();
        const result = greenRecord(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(response.bytes)));
        if (result.Code !== 200) throw invalid(); return result;
      };
      try {
        const token = greenRecord((await rpc("DescribeUploadToken", {})).Data);
        const bucket = required(token.BucketName, /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u);
        const prefix = required(token.FileNamePrefix, /^(?:[A-Za-z0-9_-]{1,128}\/){1,8}$/u);
        const origin = required(token.OssInternetEndPoint, /^(?:https:\/\/)?oss-cn-shenzhen\.aliyuncs\.com\/?$/u);
        if (!origin || typeof token.Expiration !== "number" || !Number.isSafeInteger(token.Expiration) || token.Expiration <= Date.now() / 1000 + configuration.timeoutMs / 1000 || token.Expiration > Date.now() / 1000 + 86400) throw invalid();
        const temporary: OssCredentials = {
          accessKeyId: required(token.AccessKeyId, /^(?:[A-Za-z0-9]{8,128}|STS\.[A-Za-z0-9]{4,124})$/u), secretAccessKey: required(token.AccessKeySecret, /^[\x21-\x7e]{16,256}$/u),
          sessionToken: required(token.SecurityToken, /^[\x21-\x7e]{1,8192}$/u),
        };
        const key = `${prefix}${randomUUID()}-${sha256}.${type.extension}`;
        const upload = await greenWire(fetcher, `https://${bucket}.oss-cn-shenzhen.aliyuncs.com/${key}`, { method: "PUT", body: bytes,
          headers: signOssRequest({ method: "PUT", bucket, key, region: configuration.region, now: new Date(), credentials: temporary,
            headers: { "content-type": type.mime, "content-length": String(bytes.length), "content-md5": createHash("md5").update(bytes).digest("base64"), "x-oss-forbid-overwrite": "true" } }) }, signal, 65536);
        if (upload.headers.has("x-oss-version-id") || upload.headers.has("x-oss-delete-marker")) throw invalid();
        // Green owns this temporary bucket and deletes uploaded files after 30 minutes (official local-upload contract).
        // Do not add a second upload, a public URL, an unrelated bucket, or a broad cross-account OSS role on failure.
        const response = await rpc("ImageModeration", { Service: configuration.service, ServiceParameters: JSON.stringify({ ossBucketName: bucket, ossObjectName: key, dataId }) });
        const data = greenRecord(response.Data), requestId = required(response.RequestId, /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u);
        if (data.DataId !== dataId || !Array.isArray(data.Result) || data.Result.length < 1 || data.Result.length > 100 || data.Result.some(value => {
          const result = greenRecord(value); return typeof result.Label !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(result.Label) ||
            (result.Label !== "nonLabel" && (typeof result.Confidence !== "number" || !Number.isFinite(result.Confidence) || result.Confidence < 0 || result.Confidence > 100));
        })) throw invalid();
        const clean = data.Result.every(value => greenRecord(value).Label === "nonLabel");
        const decision = data.RiskLevel === "none" ? clean ? "allow" : "review" : data.RiskLevel === "low" || data.RiskLevel === "medium" ? "review" : data.RiskLevel === "high" ? "block" : null;
        if (!decision) throw invalid(); signal.throwIfAborted();
        return Object.freeze({ decision, sha256, reviewId: requestId, policyVersion: configuration.policyVersion });
      } catch { throw invalid(); }
      finally { clearTimeout(timer); controller.abort(); }
    },
  };
}
