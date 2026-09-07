import { spawn } from "node:child_process";
import { generateKeyPairSync, X509Certificate } from "node:crypto";
import { createServer } from "node:https";
import { once } from "node:events";
import { isAbsolute, join } from "node:path";
import { lstat, realpath } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isolatedProcessEnvironment } from "./postgres-verification-policy.ts";
import { candidateNames } from "./mobile-candidate-package.ts";
import { candidateProxyHeaders, candidateProxyRoute } from "./mobile-candidate-tls-policy.ts";
import { readCandidateHttp, candidateTlsFetch } from "./mobile-candidate-tls-transport.ts";

/** Creates a one-day loopback certificate with the supplied existing Python runtime; no private files. */
export async function certificatePair(id: string, executable: string) {
  candidateNames(id);
  if (!isAbsolute(executable) || !(await lstat(executable)).isFile()) throw Error("CANDIDATE_CERTIFICATE_RUNTIME_INVALID");
  executable = await realpath(executable);
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const key = pair.privateKey.export({ format: "pem", type: "pkcs8" });
  const bytes = Buffer.isBuffer(key) ? key : Buffer.from(key);
  try {
    const certificate = await new Promise<string>((resolve, reject) => {
      const child = spawn(executable, ["-I", join(import.meta.dirname, "..", "ops", "mobile-candidate", "create-local-certificate.py"), id],
      { env: isolatedProcessEnvironment(process.env), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      let output = "", exceeded = false;
      const timer = setTimeout(() => { exceeded = true; child.kill(); }, 10000);
      child.once("error", () => { clearTimeout(timer); reject(Error("CANDIDATE_CERTIFICATE_GENERATION_FAILED")); });
      child.stdin.once("error", () => { exceeded = true; child.kill(); });
      child.stdout.setEncoding("utf8"); child.stdout.on("data", (chunk: string) => {
        output += chunk;
        if (output.length > 16384) { exceeded = true; child.kill(); }
      });
      // Never include certificate-helper diagnostics or private stdin in reports.
      child.stderr.resume();
      child.once("close", code => {
        clearTimeout(timer);
        if (code !== 0 || exceeded) reject(Error("CANDIDATE_CERTIFICATE_GENERATION_FAILED")); else resolve(output);
      });
      child.stdin.end(bytes);
    });
    const x509 = new X509Certificate(certificate);
    if (x509.ca || x509.checkIP("127.0.0.1") !== "127.0.0.1" || !x509.verify(pair.publicKey)
      || Date.parse(x509.validTo) - Date.now() > 86405000 || Date.parse(x509.validTo) <= Date.now()) throw Error("CANDIDATE_CERTIFICATE_INVALID");
    return { key: bytes, certificate, fingerprint256: x509.fingerprint256, validTo: x509.validTo };
  } catch (cause) { bytes.fill(0); throw cause; }
}
async function requestBody(request: IncomingMessage) {
  const chunks: Buffer[] = []; let bytes = 0;
  for await (const chunk of request) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += part.length;
    if (bytes > 1_048_576) throw Error("CANDIDATE_PROXY_BODY_LIMIT");
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}
export async function startCandidateTlsEdge(id: string, pythonExecutable: string) {
  const pair = await certificatePair(id, pythonExecutable);
  const backends: Partial<Record<"api" | "identity", string>> = {};
  const evidence = { origin: "", certificateFingerprint256: pair.fingerprint256, certificateValidTo: pair.validTo,
    certificateStoredOnDisk: false, systemTrustChanged: false, rejectUnauthorized: true, minimumTlsVersion: "TLSv1.2",
    forwardedRequests: 0, rejectedRoutes: 0, listenerClosed: false,
    backendExposure: "owned-loopback-only", directBackendLoginHttpStatus: null as number | null };
  const server = createServer({ key: pair.key, cert: pair.certificate, minVersion: "TLSv1.2", maxHeaderSize: 32768 },
    (request, response) => { void handle(request, response).catch(() => {
      if (!response.headersSent && !response.destroyed) { response.writeHead(502, { "cache-control": "no-store" }); response.end(); }
      else response.destroy();
    }); });
  pair.key.fill(0);
  server.requestTimeout = 8000; server.headersTimeout = 5000; server.timeout = 10000; server.maxHeadersCount = 64;
  server.maxConnections = 16; server.maxRequestsPerSocket = 1;
  server.on("connect", (_request, socket) => socket.destroy());
  server.on("upgrade", (_request, socket) => socket.destroy());
  server.on("clientError", (_error, socket) => socket.destroy());
  server.listen(0, "127.0.0.1");
  try { await once(server, "listening"); } catch (cause) { server.closeAllConnections(); throw cause; }
  const address = server.address();
  if (!address || typeof address === "string" || address.address !== "127.0.0.1") { server.close(); throw Error("CANDIDATE_TLS_BINDING_INVALID"); }
  evidence.origin = `https://127.0.0.1:${address.port}`;
  async function handle(request: IncomingMessage, response: ServerResponse) {
    response.setHeader("cache-control", "no-store");
    if (request.headers.host !== new URL(evidence.origin).host) { response.writeHead(421); response.end(); return; }
    if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(request.method ?? "")) { response.writeHead(405); response.end(); return; }
    let route: ReturnType<typeof candidateProxyRoute>;
    try { route = candidateProxyRoute(request.url ?? "", id); }
    catch { evidence.rejectedRoutes += 1; response.writeHead(404); response.end(); return; }
    const target = backends[route.service];
    if (!target) { response.writeHead(503); response.end(); return; }
    if (Number(request.headers["content-length"] ?? 0) > 1_048_576) { response.writeHead(413); response.end(); return; }
    let body: Buffer;
    try { body = await requestBody(request); }
    catch { if (!response.destroyed) { response.writeHead(413); response.end(); } return; }
    const headers = candidateProxyHeaders(request.headers, evidence.origin);
    if (body.length) headers["content-length"] = String(body.length);
    const result = await readCandidateHttp(target + route.path, { method: request.method, headers, body: body.length ? body : undefined });
    const outgoing = { ...result.headers };
    for (const name of ["connection", "keep-alive", "transfer-encoding", "trailer", "upgrade"]) delete outgoing[name];
    outgoing["cache-control"] = "no-store";
    outgoing["content-length"] = String(result.body.length);
    response.writeHead(result.status, outgoing); response.end(result.body); evidence.forwardedRequests += 1;
  }
  return { id, origin: evidence.origin, certificate: pair.certificate, fetch: candidateTlsFetch(evidence.origin, pair.certificate), evidence,
    setBackend(service: "api" | "identity", input: string) {
      const url = new URL(input);
      if (backends[service] || !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(input) || url.origin !== input)
        throw Error("CANDIDATE_TLS_BACKEND_INVALID");
      backends[service] = input;
    },
    async stop() {
      if (evidence.listenerClosed) return;
      await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); });
      if (server.listening) throw Error("CANDIDATE_TLS_STOP_UNCONFIRMED");
      evidence.listenerClosed = true;
    } };
}
export type CandidateTlsEdge = Awaited<ReturnType<typeof startCandidateTlsEdge>>;
