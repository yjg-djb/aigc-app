import { createHash, createHmac } from "node:crypto";
import { safetyError, safetyHash, type SafetyReviewProvider } from "../context/agent-safety-review.ts";

export interface TencentImageSafetyConfiguration {
  readonly secretId: string; readonly secretKey: string; readonly sessionToken?: string; readonly region: string;
  readonly bizType: string; readonly policyVersion: string; readonly scopeHash: string; readonly timeoutMs: number;
}
const endpoint = "https://ims.tencentcloudapi.com/", host = "ims.tencentcloudapi.com";
const contentType = "application/json; charset=utf-8", signedHeaders = "content-type;host;x-tc-action";
const hmac = (key: string | Uint8Array, value: string) => createHmac("sha256", key).update(value).digest();

/** Tencent API 3.0, fixed IMS endpoint/action. No dependency on mobile SDKs or environment credentials. */
export function tencentImageSafetyHeaders(configuration: TencentImageSafetyConfiguration, body: string, timestamp: number) {
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10), scope = `${date}/ims/tc3_request`;
  const canonical = `POST\n/\n\ncontent-type:${contentType}\nhost:${host}\nx-tc-action:imagemoderation\n\n${signedHeaders}\n${safetyHash(body)}`;
  const signing = hmac(hmac(hmac(`TC3${configuration.secretKey}`, date), "ims"), "tc3_request");
  const signature = hmac(signing, `TC3-HMAC-SHA256\n${timestamp}\n${scope}\n${safetyHash(canonical)}`).toString("hex");
  return { "Content-Type": contentType, Host: host, "X-TC-Action": "ImageModeration", "X-TC-Version": "2020-12-29", "X-TC-Region": configuration.region,
    "X-TC-Timestamp": String(timestamp), Authorization: `TC3-HMAC-SHA256 Credential=${configuration.secretId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    ...(configuration.sessionToken ? { "X-TC-Token": configuration.sessionToken } : {}) };
}

export function createTencentImageSafetyProvider(input: TencentImageSafetyConfiguration, fetcher: typeof fetch = fetch): SafetyReviewProvider {
  const configuration = Object.freeze({ ...input });
  return { scopeHash: configuration.scopeHash, policyVersion: configuration.policyVersion,
    async review(dataId, received, signal) {
      signal.throwIfAborted();
      if (!/^[a-f0-9]{64}$/u.test(dataId) || received.byteLength < 16 || received.byteLength > 7000000) throw safetyError("AI_SAFETY_IMAGE_SIZE_INVALID", 422);
      const bytes = Buffer.from(received), sha256 = safetyHash(bytes), md5 = createHash("md5").update(bytes).digest("hex");
      const body = JSON.stringify({ BizType: configuration.bizType, DataId: dataId, FileContent: bytes.toString("base64"), Type: "IMAGE" });
      if (Buffer.byteLength(body) >= 10000000) throw safetyError("AI_SAFETY_IMAGE_SIZE_INVALID", 422);
      const controller = new AbortController(); let reader: ReadableStreamDefaultReader<Uint8Array> | undefined, rejectStop!: (reason: Error) => void;
      const stopped = new Promise<never>((_, reject) => { rejectStop = reject; });
      const stop = () => { controller.abort(); rejectStop(safetyError("AI_SAFETY_RESPONSE_UNKNOWN")); if (reader) void reader.cancel().catch(() => undefined); };
      signal.addEventListener("abort", stop, { once: true }); if (signal.aborted) stop();
      const timer = setTimeout(stop, configuration.timeoutMs);
      const request = (async () => {
        controller.signal.throwIfAborted();
        const response = await fetcher(endpoint, { method: "POST", body, headers: tencentImageSafetyHeaders(configuration, body, Math.floor(Date.now() / 1000)),
          signal: controller.signal, redirect: "error", credentials: "omit", cache: "no-store" });
        if (controller.signal.aborted) { void response.body?.cancel().catch(() => undefined); throw safetyError(); }
        try {
          if (response.status !== 200 || response.redirected || !response.body || response.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") throw safetyError();
          const length = response.headers.get("content-length"); if (length !== null && (!/^\d+$/u.test(length) || Number(length) > 1048576)) throw safetyError();
          reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0, count = 0;
          while (true) { const item = await reader.read(); controller.signal.throwIfAborted(); if (item.done) break;
            total += item.value.byteLength; if (total > 1048576 || ++count > 4096) throw safetyError(); chunks.push(item.value); }
          const parsed: unknown = JSON.parse(Buffer.concat(chunks, total).toString("utf8"));
          if (!parsed || typeof parsed !== "object" || !("Response" in parsed) || !parsed.Response || typeof parsed.Response !== "object") throw safetyError();
          const result = parsed.Response as Record<string, unknown>;
          if ("Error" in result || result.DataId !== dataId || result.BizType !== configuration.bizType || typeof result.RequestId !== "string"
            || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(result.RequestId) || typeof result.FileMD5 !== "string" || (result.FileMD5 !== "" && result.FileMD5.toLowerCase() !== md5)) throw safetyError();
          const decision = result.Suggestion === "Pass" ? "allow" : result.Suggestion === "Review" ? "review" : result.Suggestion === "Block" ? "block" : null;
          if (!decision) throw safetyError();
          return Object.freeze({ decision, sha256, reviewId: result.RequestId, policyVersion: configuration.policyVersion });
        } catch { if (reader) void reader.cancel().catch(() => undefined); else void response.body?.cancel().catch(() => undefined); throw safetyError("AI_SAFETY_RESPONSE_UNKNOWN"); }
        finally { reader?.releaseLock(); reader = undefined; }
      })();
      try { return await Promise.race([request, stopped]); }
      catch { throw safetyError("AI_SAFETY_RESPONSE_UNKNOWN"); }
      finally { clearTimeout(timer); signal.removeEventListener("abort", stop); }
    },
  };
}
