import { createHash, createHmac } from "node:crypto";
import { parseXML } from "@aws-sdk/xml-builder";
import { privateResultError } from "../context/ai-private-result.ts";

export interface OssCredentials { readonly accessKeyId: string; readonly secretAccessKey: string; readonly sessionToken?: string; }
export interface OssTarget { readonly bucket: string; readonly region: string; readonly internal: boolean; }
const invalid = () => privateResultError("AI_OSS_CONFIGURATION_INVALID", 500);
const wireError = () => privateResultError("AI_OSS_RESPONSE_INVALID", 502);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const hmac = (key: string | Buffer, value: string) => createHmac("sha256", key).update(value).digest();
const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/gu, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

export function ossOrigin(target: OssTarget): string {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u.test(target.bucket) || target.region !== "cn-shenzhen" || typeof target.internal !== "boolean") throw invalid();
  return `https://${target.bucket}.oss-${target.region}${target.internal ? "-internal" : ""}.aliyuncs.com`;
}

/** OSS native V4; subresource names without values must not gain an equals sign. */
export function signOssRequest(input: {
  readonly method: "GET" | "HEAD" | "PUT" | "DELETE"; readonly bucket: string; readonly region: string;
  readonly key: string; readonly query?: string; readonly headers: Readonly<Record<string, string>>;
  readonly credentials: OssCredentials; readonly now: Date;
}): Readonly<Record<string, string>> {
  const { credentials } = input;
  // STS temporary AccessKey IDs use an official "STS." prefix; retain exact header-safe syntax.
  if (!/^(?:[A-Za-z0-9]{1,128}|STS\.[A-Za-z0-9]{1,124})$/u.test(credentials.accessKeyId) || !/^[\x21-\x7e]{1,256}$/u.test(credentials.secretAccessKey) ||
    (credentials.accessKeyId.startsWith("STS.") && !credentials.sessionToken) ||
    (credentials.sessionToken !== undefined && !/^[\x21-\x7e]{1,8192}$/u.test(credentials.sessionToken))) throw invalid();
  const timestamp = input.now.toISOString().replace(/[:-]|\.\d{3}/gu, ""), day = timestamp.slice(0, 8);
  const headers: Record<string, string> = { ...input.headers, "x-oss-date": timestamp, "x-oss-content-sha256": "UNSIGNED-PAYLOAD" };
  if (credentials.sessionToken) headers["x-oss-security-token"] = credentials.sessionToken;
  if (Object.entries(headers).some(([key, value]) => !/^[a-z0-9-]+$/u.test(key) || /[\r\n]/u.test(value) || value !== value.trim())) throw invalid();
  const names = Object.keys(headers).sort();
  const additional = names.filter(name => !name.startsWith("x-oss-") && name !== "content-type" && name !== "content-md5").join(";");
  const path = `/${input.bucket}/${input.key}`.split("/").map(encode).join("/");
  const canonical = [input.method, path, input.query ?? "", names.map(name => `${name}:${headers[name]}\n`).join(""), additional, "UNSIGNED-PAYLOAD"].join("\n");
  const scope = `${day}/${input.region}/oss/aliyun_v4_request`;
  const signingKey = hmac(hmac(hmac(hmac(`aliyun_v4${credentials.secretAccessKey}`, day), input.region), "oss"), "aliyun_v4_request");
  const signature = hmac(signingKey, ["OSS4-HMAC-SHA256", timestamp, scope, sha(canonical)].join("\n")).toString("hex");
  return Object.freeze({ ...headers, authorization: `OSS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope},${additional ? `AdditionalHeaders=${additional},` : ""}Signature=${signature}` });
}

export function xmlRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw wireError();
  return value as Record<string, unknown>;
}
export function ossXml(bytes: Uint8Array): Record<string, unknown> {
  if (!bytes.byteLength || bytes.byteLength > 65536) throw wireError();
  try {
    const value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (/<!/u.test(value)) throw wireError(); // No DTD, entities, comments or CDATA in metadata.
    return xmlRecord(parseXML(value));
  } catch { throw wireError(); }
}

export function createOssTransport(config: OssTarget & { readonly credentials: OssCredentials; readonly timeoutMs: number }, fetcher: typeof fetch = fetch) {
  const origin = ossOrigin(config), credentials = Object.freeze({ ...config.credentials });
  if (!Number.isSafeInteger(config.timeoutMs) || config.timeoutMs < 1 || config.timeoutMs > 30000) throw invalid();
  if (credentials.accessKeyId.length < 8 || credentials.secretAccessKey.length < 16) throw invalid();
  signOssRequest({ ...config, credentials, method: "GET", key: "", headers: {}, now: new Date() });
  return async (input: { readonly method: "GET" | "HEAD" | "PUT" | "DELETE"; readonly key?: string; readonly query?: "bucketInfo" | "policyStatus" | "versioning" | "acl";
    readonly body?: Uint8Array; readonly headers?: Readonly<Record<string, string>>; readonly maxBytes: number; readonly signal: AbortSignal }) => {
    const key = input.key ?? "";
    if (!key && (input.method !== "GET" || !input.query) || key && input.query !== undefined && (input.query !== "acl" || input.method !== "GET") ||
      input.body !== undefined && (input.method !== "PUT" || input.body.byteLength < 1 || input.body.byteLength > 8 * 1024 * 1024)) throw invalid();
    if ((key && !/^(?:ai-private-results|designer-delivery-copies|company-private-assets|personal-models|personal-model-quarantine)\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/[a-f0-9]{64}\.(?:png|jpg|webp)$/u.test(key)
      && !(input.body===undefined && /^(?:DELETE|HEAD)$/u.test(input.method) && /^creation-materials\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.(?:png|jpg|webp|mp4|mov)$/u.test(key))) ||
      !Number.isSafeInteger(input.maxBytes) || input.maxBytes < 0 || input.maxBytes > 8 * 1024 * 1024) throw invalid();
    const controller = new AbortController();
    const signal = AbortSignal.any([input.signal, controller.signal]);
    let rejectAbort!: (reason: Error) => void;
    const stopped = new Promise<never>((_, reject) => { rejectAbort = reject; });
    const onAbort = () => rejectAbort(privateResultError("AI_OSS_REQUEST_STOPPED", 504));
    signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    const operation = async () => {
      signal.throwIfAborted();
      const response = await fetcher(`${origin}/${key}${input.query ? `?${input.query}` : ""}`, { method: input.method, redirect: "error", signal,
        headers: signOssRequest({ ...config, credentials, ...input, key, headers: input.headers ?? {}, now: new Date() }),
        ...(input.body ? { body: Buffer.from(input.body) } : {}) });
      const declared = response.headers.get("content-length");
      if (declared !== null && (!/^\d+$/u.test(declared) || (input.method !== "HEAD" && Number(declared) > input.maxBytes))) { await response.body?.cancel(); throw wireError(); }
      const chunks: Uint8Array[] = []; let size = 0, count = 0;
      if (response.body) {
        const reader = response.body.getReader();
        try {
          while (true) {
            signal.throwIfAborted(); const result = await reader.read(); if (result.done) break;
            if (++count > 4096 || result.value.byteLength > input.maxBytes - size) throw wireError();
            size += result.value.byteLength; chunks.push(result.value);
          }
        } finally { await reader.cancel(); reader.releaseLock(); }
      }
      signal.throwIfAborted();
      if (input.method !== "HEAD" && declared !== null && Number(declared) !== size) throw wireError();
      return { status: response.status, headers: response.headers, bytes: Buffer.concat(chunks, size) };
    };
    try { return await Promise.race([operation(), stopped]); }
    catch { throw privateResultError("AI_OSS_REQUEST_FAILED", 503); }
    finally { clearTimeout(timer); signal.removeEventListener("abort", onAbort); controller.abort(); }
  };
}
