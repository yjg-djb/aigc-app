import { createServer } from "node:https";
import { createSecureContext } from "node:tls";
import { request as requestHttp } from "node:http";
import { candidateProxyRoute } from "../../scripts/mobile-candidate-tls-policy.ts";
import { readEdgeInput } from "./edge-input.ts";
import { candidateEdgeCacheControl, candidateEdgeResponsePolicy, createEdgeResponseCollector } from "./edge-response.ts";
import { isCandidateLoginImage, LOGIN_IMAGE_BYTES, verifyCandidateLoginImage } from "./edge-login-image.ts";
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import type { SecureContext, TLSSocket } from "node:tls";

type EdgePolicy = {
  origin: (value: string) => URL;
  headers: (input: IncomingHttpHeaders, origin: string) => Record<string, string | string[]>;
  serverName?: string;
  agentRuntime?: boolean;
  preserveStagingLoginImage?: boolean;
  admit?: (route: ReturnType<typeof candidateProxyRoute>, method: string) => boolean;
  route?: typeof candidateProxyRoute;
  localResponse?: (request: IncomingMessage, response: ServerResponse) => boolean;
};

// Entry points choose a policy in code, never from stdin, environment or request data.
export async function runCandidateEdge(policy: EdgePolicy) {
  try {
    const configuration = await readEdgeInput(process.stdin, policy.origin);
    const context = policy.serverName ? createSecureContext({ key: configuration.key, cert: configuration.certificate, minVersion: "TLSv1.2" }) : undefined;
    const server = createServer({ key: configuration.key, cert: configuration.certificate, minVersion: "TLSv1.2", maxHeaderSize: 32768,
        ...(context ? { SNICallback: (name: string, done: (error: Error | null, context?: SecureContext) => void) => {
          if (name !== policy.serverName) done(Error("CANDIDATE_EDGE_SNI_INVALID")); else done(null, context);
        } } : {}) },
      (request, response) => { void handle(request, response).catch(() => {
        if (!response.headersSent && !response.destroyed) { response.writeHead(502, { "cache-control": "no-store" }); response.end(); }
        else response.destroy();
      }); });
    configuration.key = "";
    const collectResponse = createEdgeResponseCollector();
    server.requestTimeout = 8000; server.headersTimeout = 5000; server.timeout = 10000;
    server.maxHeadersCount = 64; server.maxConnections = 16; server.maxRequestsPerSocket = 1;
    server.on("connect", (_request, socket) => socket.destroy());
    server.on("upgrade", (_request, socket) => socket.destroy());
    server.on("clientError", (_error, socket) => socket.destroy());
    async function handle(request: IncomingMessage, response: ServerResponse) {
      response.setHeader("cache-control", "no-store");
      if (request.headers.host !== new URL(configuration.origin).host
        || (policy.serverName && (request.socket as TLSSocket).servername !== policy.serverName)) { response.writeHead(421); response.end(); return; }
      if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(request.method ?? "")) { response.writeHead(405); response.end(); return; }
      if (policy.localResponse?.(request, response)) return;
      let route: ReturnType<typeof candidateProxyRoute>;
      try { route = (policy.route ?? candidateProxyRoute)(request.url ?? "", configuration.id, policy.agentRuntime); }
      catch { response.writeHead(404); response.end(); return; }
      if (policy.admit && !policy.admit(route, request.method!)) {
        response.writeHead(503, { "retry-after": "30" }); response.end(); return;
      }
      const responsePolicy = candidateEdgeResponsePolicy(route, request.method);
      request.socket.setTimeout(responsePolicy.timeoutMs + 2000);
      if (Number(request.headers["content-length"] ?? 0) > 1_048_576) { response.writeHead(413); response.end(); return; }
      const body: Buffer[] = []; let bytes = 0;
      for await (const part of request) {
        bytes += part.length;
        if (bytes > 1_048_576) { response.writeHead(413); response.end(); return; }
        body.push(Buffer.from(part));
      }
      const headers = policy.headers(request.headers, configuration.origin);
      const loginImageRequest = policy.preserveStagingLoginImage === true && isCandidateLoginImage(route, request.method);
      if (loginImageRequest) headers["accept-encoding"] = "identity";
      if (bytes) headers["content-length"] = String(bytes);
      // Targets cannot be supplied by a URL, header, environment variable or request body.
      const target = route.service === "api" ? "http://api:8787" : route.service === "agent" ? "http://agent:8000" : "http://identity:8080";
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const fail = (error: Error) => { if (!settled) { settled = true; reject(error); } };
        const upstream = requestHttp(target + route.path, { method: request.method, headers, agent: false, maxHeaderSize: 32768,
          signal: AbortSignal.timeout(responsePolicy.timeoutMs) }, incoming => {
          void (async () => {
            const loginImageResponse = loginImageRequest && incoming.statusCode === 200;
            const output = await collectResponse(incoming, loginImageResponse ? LOGIN_IMAGE_BYTES : responsePolicy.maxBytes);
            if (settled || response.destroyed) { output.release(); resolve(); return; }
            if (loginImageResponse) {
              try { verifyCandidateLoginImage(incoming, output.bytes, request.method); }
              catch (cause) { output.release(); throw cause; }
            }
            settled = true;
            const outgoing = { ...incoming.headers };
            const connection = String(outgoing.connection ?? "").toLowerCase().split(",").map(name => name.trim());
            for (const name of [...connection, "connection", "keep-alive", "transfer-encoding", "trailer", "upgrade"]) delete outgoing[name];
            outgoing["cache-control"] = candidateEdgeCacheControl(route, request.method);
            outgoing["content-length"] = String(loginImageResponse && request.method === "HEAD" ? LOGIN_IMAGE_BYTES : output.bytes.length);
            response.once("close", output.release);
            try { response.writeHead(incoming.statusCode ?? 502, outgoing); response.end(output.bytes, output.release); resolve(); }
            catch (cause) { output.release(); reject(cause); }
          })().catch(fail);
        });
        upstream.once("error", fail); upstream.end(bytes ? Buffer.concat(body) : undefined);
      });
    }
    server.on("error", () => { process.stderr.write("CANDIDATE_EDGE_LISTEN_FAILED\n"); process.exitCode = 1; });
    server.listen(8443, "0.0.0.0", () => process.stdout.write("CANDIDATE_EDGE_READY\n"));
    process.once("SIGTERM", () => { server.closeAllConnections(); server.close(error => { process.exitCode = error ? 1 : 0; }); });
  } catch {
    process.stderr.write("CANDIDATE_EDGE_START_FAILED\n"); process.exitCode = 1;
  }
}
