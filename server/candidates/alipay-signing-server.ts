import { createServer } from "node:http";
import { chmodSync } from "node:fs";
import { captureSigningPolicy, validateAlipaySigningFields, type AlipaySigningPolicy } from "../integrations/alipay-signing-policy.ts";
import { captureAlipaySigning, type AlipaySigningProvider } from "../integrations/alipay-signing.ts";

/** The listening socket is the only entry point; deployment grants access only to the API container. */
export async function startAlipaySigningServer(socketPath: string, policyInput: AlipaySigningPolicy, provider: AlipaySigningProvider) {
  const policy = captureSigningPolicy(policyInput), signer = captureAlipaySigning({ signingProvider: provider });
  let active = 0, window = Date.now(), count = 0;
  const server = createServer((req, res) => {
    let finished = false, admitted = false, size = 0;
    const chunks: Buffer[] = [];
    const finish = (status: number, body: object) => {
      if (finished) return; finished = true; clearTimeout(timer); if (admitted) active--;
      const raw = JSON.stringify(body); res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(raw), Connection: "close", "Cache-Control": "no-store" }); res.end(raw);
    };
    const timer = setTimeout(() => { finish(503, { code: "SIGNER_UNAVAILABLE" }); req.destroy(); }, 1000);
    res.on("close", () => { if (!finished) { finished = true; clearTimeout(timer); if (admitted) active--; } });
    if (req.method === "GET" && req.url === "/health" && !req.headers["transfer-encoding"] && !req.headers["content-length"]) {
      finish(200, { status: "ready", contract: "alipay-isolated-signing-v1", appPublicKeySha256: signer.publicKeySha256 }); return;
    }
    if (req.method !== "POST" || req.url !== "/v1/sign" || req.headers["content-type"] !== "application/json" || req.headers["transfer-encoding"] ||
      typeof req.headers["content-length"] !== "string" || !/^[1-9][0-9]{0,3}$/u.test(req.headers["content-length"]) || Number(req.headers["content-length"]) > 8192) {
      finish(400, { code: "SIGNER_REQUEST_REJECTED" }); return;
    }
    if (Date.now() - window >= 60000) { window = Date.now(); count = 0; }
    if (active >= 4 || ++count > 120) { finish(429, { code: "SIGNER_BUSY" }); return; }
    active++; admitted = true;
    req.on("error", () => finish(400, { code: "SIGNER_REQUEST_REJECTED" }));
    req.on("data", (chunk: Buffer) => { size += chunk.length; if (size > 8192) { finish(400, { code: "SIGNER_REQUEST_REJECTED" }); req.destroy(); } else chunks.push(chunk); });
    req.on("end", async () => {
      try {
        if (finished) return;
        const raw = Buffer.concat(chunks), value: unknown = JSON.parse(raw.toString());
        if (!value || typeof value !== "object" || Array.isArray(value) || JSON.stringify(value) !== raw.toString() || Object.keys(value).sort().join(",") !== "fields,version" ||
          !("version" in value) || value.version !== 1 || !("fields" in value)) throw Error();
        const fields = validateAlipaySigningFields(value.fields, policy);
        const signature = await signer.sign(fields);
        finish(200, { version: 1, signature });
      } catch { finish(400, { code: "SIGNER_REQUEST_REJECTED" }); }
    });
  });
  server.maxConnections = 16; server.maxRequestsPerSocket = 1; server.headersTimeout = 1500; server.requestTimeout = 1500; server.setTimeout(1500, socket => socket.destroy());
  server.on("clientError", (_error, socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(socketPath, () => { server.off("error", reject); resolve(); }); });
  chmodSync(socketPath, 0o660);
  return { publicKeySha256: signer.publicKeySha256, stop: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }) };
}
