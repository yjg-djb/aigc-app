import { createServer } from "node:https";
import { createSecureContext } from "node:tls";
import { request as requestHttp } from "node:http";
import { candidateProxyRoute } from "../../scripts/mobile-candidate-tls-policy.ts";
import { readEdgeInput } from "./edge-input.ts";
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import type { SecureContext, TLSSocket } from "node:tls";

type EdgePolicy = {
  origin: (value: string) => URL;
  headers: (input: IncomingHttpHeaders, origin: string) => Record<string, string | string[]>;
  serverName?: string;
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
      const headers = policy.headers(request.headers, configuration.origin);
      if (bytes) headers["content-length"] = String(bytes);
      // Targets cannot be supplied by a URL, header, environment variable or request body.
      const target = route.service === "api" ? "http://api:8787" : "http://identity:8080";
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const fail = (error: Error) => { if (!settled) { settled = true; reject(error); } };
        const upstream = requestHttp(target + route.path, { method: request.method, headers, agent: false, maxHeaderSize: 32768,
          signal: AbortSignal.timeout(8000) }, incoming => {
          const output: Buffer[] = []; let size = 0;
          incoming.on("data", (part: Buffer) => {
            if (settled) return;
            size += part.length;
            if (size > 1_048_576) {
              // Reject synchronously: destroy's asynchronous error must not race a buffered end event.
              fail(Error("CANDIDATE_EDGE_RESPONSE_LIMIT")); upstream.destroy(); incoming.destroy();
            } else output.push(part);
          });
          incoming.once("error", fail);
          incoming.once("end", () => {
            if (settled) return;
            settled = true;
            const outgoing = { ...incoming.headers };
            const connection = String(outgoing.connection ?? "").toLowerCase().split(",").map(name => name.trim());
            for (const name of [...connection, "connection", "keep-alive", "transfer-encoding", "trailer", "upgrade"]) delete outgoing[name];
            outgoing["cache-control"] = "no-store"; outgoing["content-length"] = String(size);
            response.writeHead(incoming.statusCode ?? 502, outgoing); response.end(Buffer.concat(output)); resolve();
          });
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
