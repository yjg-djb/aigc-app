import { request } from "node:http";
import { createHash, createPublicKey } from "node:crypto";
import type { AlipaySigningProvider, AlipaySigningFields } from "./alipay-signing.ts";

const unavailable = () => Object.assign(new Error("支付宝独立签名服务不可用"), { code: "ALIPAY_SIGNING_UNAVAILABLE", status: 503 });
/** Unix socket only. No TCP, redirect, environment proxy, retry or private-key fallback. */
export function createAlipaySigningClient(socketPath: string, publicKeyPem: string): AlipaySigningProvider {
  if (typeof socketPath !== "string" || !/^\/run\/[a-zA-Z0-9_./-]+\.sock$/u.test(socketPath) || socketPath.includes("..") || socketPath.length > 100) throw unavailable();
  const expectedKey = createHash("sha256").update(createPublicKey(publicKeyPem).export({ type: "spki", format: "der" })).digest("hex");
  return Object.freeze({ publicKeyPem, check() {
    return new Promise<void>((resolve, reject) => {
      const req = request({ socketPath, path: "/health", method: "GET", agent: false });
      let done = false;
      const timer = setTimeout(() => finish(false), 1500);
      function finish(ok: boolean) { if (done) return; done = true; clearTimeout(timer); req.destroy(); if (ok) resolve(); else reject(unavailable()); }
      req.on("error", () => finish(false));
      req.on("response", res => {
        let size = 0; const chunks: Buffer[] = [];
        if (res.statusCode !== 200 || res.headers["content-type"] !== "application/json") { res.destroy(); finish(false); return; }
        res.on("data", (chunk: Buffer) => { size += chunk.length; if (size > 512) { res.destroy(); finish(false); } else chunks.push(chunk); });
        res.on("error", () => finish(false)); res.on("aborted", () => finish(false));
        res.on("end", () => {
          try {
            const value = JSON.parse(Buffer.concat(chunks).toString());
            finish(value?.status === "ready" && value.contract === "alipay-isolated-signing-v1" && value.appPublicKeySha256 === expectedKey);
          } catch { finish(false); }
        });
      }); req.end();
    });
  }, sign(fields: AlipaySigningFields, signal?: AbortSignal) {
    const body = JSON.stringify({ version: 1, fields });
    if (Buffer.byteLength(body) > 8192 || signal?.aborted) return Promise.reject(unavailable());
    return new Promise<string>((resolve, reject) => {
      let finished = false;
      const req = request({ socketPath, path: "/v1/sign", method: "POST", agent: false,
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), Connection: "close" } });
      const timer = setTimeout(() => finish(), 1500);
      const abort = () => finish();
      function finish(signature?: string) {
        if (finished) return; finished = true; clearTimeout(timer); signal?.removeEventListener("abort", abort); req.destroy();
        if (signature === undefined) reject(unavailable()); else resolve(signature);
      }
      signal?.addEventListener("abort", abort, { once: true });
      req.on("error", () => finish());
      req.on("response", res => {
        if (res.statusCode !== 200 || res.headers["content-type"] !== "application/json" || !/^[1-9][0-9]{0,2}$/u.test(res.headers["content-length"] ?? "") || Number(res.headers["content-length"]) > 512) { res.destroy(); finish(); return; }
        const chunks: Buffer[] = []; let size = 0;
        res.on("data", (chunk: Buffer) => { size += chunk.length; if (size > 512) { res.destroy(); finish(); } else chunks.push(chunk); });
        res.on("error", () => finish());
        res.on("aborted", () => finish());
        res.on("end", () => {
          try {
            const value: unknown = JSON.parse(Buffer.concat(chunks).toString());
            if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== "signature,version" ||
              !("version" in value) || value.version !== 1 || !("signature" in value) || typeof value.signature !== "string" || !/^[A-Za-z0-9+/]{342}==$/u.test(value.signature)) throw unavailable();
            finish(value.signature);
          } catch { finish(); }
        });
      });
      if (signal?.aborted) finish(); else req.end(body);
    });
  } });
}
