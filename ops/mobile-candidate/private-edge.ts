import { createServer } from "node:https";
import { request as requestHttp } from "node:http";
import { candidateNames } from "../../scripts/mobile-candidate-package.ts";
import { candidateProxyHeaders, candidateProxyRoute, candidateTlsOrigin } from "../../scripts/mobile-candidate-tls-policy.ts";
import type { IncomingMessage, ServerResponse } from "node:http";

// Only this process receives the ephemeral TLS key, through stdin after its Docker port is inspected.
const chunks: Buffer[] = []; let length = 0;
const inputTimer = setTimeout(() => process.exit(1), 30000);
for await (const part of process.stdin) {
  length += part.length;
  if (length > 32768) throw Error("CANDIDATE_EDGE_INPUT_LIMIT");
  chunks.push(Buffer.from(part));
}
clearTimeout(inputTimer);
const raw = Buffer.concat(chunks);
const configuration = JSON.parse(raw.toString("utf8")) as { id: string; origin: string; key: string; certificate: string };
raw.fill(0); for (const chunk of chunks) chunk.fill(0);
candidateNames(configuration.id); candidateTlsOrigin(configuration.origin);
const server = createServer({ key: configuration.key, cert: configuration.certificate, minVersion: "TLSv1.2", maxHeaderSize: 32768 },
  (request, response) => { void handle(request, response).catch(() => {
    if (!response.headersSent && !response.destroyed) { response.writeHead(502, { "cache-control": "no-store" }); response.end(); }
    else response.destroy();
  }); });
configuration.key = "";
server.requestTimeout = 8000; server.headersTimeout = 5000; server.timeout = 10000;
server.maxHeadersCount = 64; server.maxConnections = 16; server.maxRequestsPerSocket = 1;
server.on("connect", (_request, socket) => socket.destroy());
server.on("upgrade", (_request, socket) => socket.destroy());
server.on("clientError", (_error, socket) => socket.destroy());
async function handle(request: IncomingMessage, response: ServerResponse) {
  response.setHeader("cache-control", "no-store");
  if (request.headers.host !== new URL(configuration.origin).host) { response.writeHead(421); response.end(); return; }
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(request.method ?? "")) { response.writeHead(405); response.end(); return; }
  let route: ReturnType<typeof candidateProxyRoute>;
  try { route = candidateProxyRoute(request.url ?? "", configuration.id); }
  catch { response.writeHead(404); response.end(); return; }
  if (Number(request.headers["content-length"] ?? 0) > 1_048_576) { response.writeHead(413); response.end(); return; }
  const body: Buffer[] = []; let bytes = 0;
  for await (const part of request) {
    bytes += part.length;
    if (bytes > 1_048_576) { response.writeHead(413); response.end(); return; }
    body.push(Buffer.from(part));
  }
  const headers = candidateProxyHeaders(request.headers, configuration.origin);
  if (bytes) headers["content-length"] = String(bytes);
  // Targets cannot be supplied by a URL, header, environment variable or request body.
  const target = route.service === "api" ? "http://api:8787" : "http://identity:8080";
  await new Promise<void>((resolve, reject) => {
    const upstream = requestHttp(target + route.path, { method: request.method, headers, agent: false, maxHeaderSize: 32768,
      signal: AbortSignal.timeout(8000) }, incoming => {
      const output: Buffer[] = []; let size = 0;
      incoming.on("data", (part: Buffer) => { size += part.length;
        if (size > 1_048_576) upstream.destroy(Error("CANDIDATE_EDGE_RESPONSE_LIMIT")); else output.push(part); });
      incoming.once("error", reject);
      incoming.once("end", () => {
        const outgoing = { ...incoming.headers };
        const connection = String(outgoing.connection ?? "").toLowerCase().split(",").map(name => name.trim());
        for (const name of [...connection, "connection", "keep-alive", "transfer-encoding", "trailer", "upgrade"]) delete outgoing[name];
        outgoing["cache-control"] = "no-store"; outgoing["content-length"] = String(size);
        response.writeHead(incoming.statusCode ?? 502, outgoing); response.end(Buffer.concat(output)); resolve();
      });
    });
    upstream.once("error", reject); upstream.end(bytes ? Buffer.concat(body) : undefined);
  });
}
server.listen(8443, "0.0.0.0", () => process.stdout.write("CANDIDATE_EDGE_READY\n"));
process.once("SIGTERM", () => { server.closeAllConnections(); server.close(error => { process.exitCode = error ? 1 : 0; }); });
