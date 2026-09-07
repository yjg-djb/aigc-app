import { createServer } from "node:https";
import { createSecureContext } from "node:tls";
import { request } from "node:http";
function candidateForwardingHeaders(input, url) {
  const connection = new Set(String(input.connection ?? "").toLowerCase().split(",").map((value) => value.trim()));
  const headers = {};
  for (const [name, value] of Object.entries(input)) {
    if (value === void 0 || connection.has(name) || /^(?:host|connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade|forwarded|x-forwarded-.*|x-real-ip|x-ssl-.*|ssl-client-.*|x-client-cert|traceparent|tracestate|baggage|b3|x-b3-.*|x-ot-span-context)$/u.test(name)) continue;
    headers[name] = value;
  }
  return {
    ...headers,
    host: url.host,
    "x-forwarded-proto": "https",
    "x-forwarded-host": url.host,
    "x-forwarded-port": url.port || "443",
    "x-forwarded-for": "127.0.0.1",
    connection: "close"
  };
}
const REMOTE_CANDIDATE_ORIGIN = "https://staging.fcztcx.com";
const REMOTE_CANDIDATE_SERVER_NAME = "staging.fcztcx.com";
function remoteCandidateTlsOrigin(value) {
  if (value !== REMOTE_CANDIDATE_ORIGIN) throw Error("CANDIDATE_REMOTE_TLS_ORIGIN_INVALID");
  return new URL(REMOTE_CANDIDATE_ORIGIN);
}
function remoteCandidateProxyHeaders(input, origin) {
  return candidateForwardingHeaders(input, remoteCandidateTlsOrigin(origin));
}
function candidateNames(id) {
  if (!/^[a-f0-9]{32}$/u.test(id)) throw Error("CANDIDATE_ID_INVALID");
  return { project: `ido-candidate-${id}`, realm: `ido-candidate-${id}`, database: `ido_mobile_candidate_${id}` };
}
const CANDIDATE_API_PREFIX = "/mobile-candidate/app-api";
const CANDIDATE_AUTH_PREFIX = "/mobile-candidate/auth";
function candidateProxyRoute(raw, id) {
  const realm = candidateNames(id).realm;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("#") || raw.length > 8192) throw Error("CANDIDATE_TLS_PATH_REJECTED");
  const [path] = raw.split("?", 1);
  let decoded;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    throw Error("CANDIDATE_TLS_PATH_REJECTED");
  }
  if (/[\\%;]/u.test(decoded) || [...decoded].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) || decoded.split("/").some((part) => part === "." || part === "..") || decoded.includes("//") || decoded !== path)
    throw Error("CANDIDATE_TLS_PATH_REJECTED");
  if (path.startsWith(`${CANDIDATE_API_PREFIX}/api/`)) return { service: "api", path: raw.slice(CANDIDATE_API_PREFIX.length) };
  if (path.startsWith(`${CANDIDATE_AUTH_PREFIX}/realms/${realm}/`) || path.startsWith(`${CANDIDATE_AUTH_PREFIX}/resources/`))
    return { service: "identity", path: raw };
  throw Error("CANDIDATE_TLS_PATH_REJECTED");
}
function parseEdgeInput(raw, origin) {
  try {
    if (!raw.length || raw.length > 32768) throw Error();
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    let offset = 0;
    const skip = () => {
      while (/^[\t\r\n ]$/u.test(text[offset] ?? "")) offset++;
    };
    const take = (value2) => {
      skip();
      if (text[offset++] !== value2) throw Error();
    };
    const token = /"(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/uy;
    const string = () => {
      skip();
      token.lastIndex = offset;
      const match = token.exec(text);
      if (!match) throw Error();
      offset = token.lastIndex;
      return JSON.parse(match[0]);
    };
    const values = /* @__PURE__ */ new Map();
    take("{");
    for (let index = 0; index < 4; index++) {
      if (index) take(",");
      const name = string();
      take(":");
      const value2 = string();
      if (!["id", "origin", "key", "certificate"].includes(name) || values.has(name)) throw Error();
      values.set(name, value2);
    }
    take("}");
    skip();
    if (offset !== text.length) throw Error();
    const value = Object.fromEntries(values);
    candidateNames(value.id);
    origin(value.origin);
    if (!value.key.length || value.key.length > 8192 || !value.certificate.length || value.certificate.length > 2e4) throw Error();
    return value;
  } catch {
    throw Error("CANDIDATE_EDGE_INPUT_INVALID");
  }
}
async function readEdgeInput(input, origin) {
  const chunks = [];
  let length = 0;
  let raw;
  const timer = setTimeout(() => input.destroy(Error("CANDIDATE_EDGE_INPUT_TIMEOUT")), 3e4);
  try {
    for await (const part of input) {
      const chunk = Buffer.from(part);
      length += chunk.length;
      if (length > 32768) {
        chunk.fill(0);
        throw Error("CANDIDATE_EDGE_INPUT_LIMIT");
      }
      chunks.push(chunk);
    }
    raw = Buffer.concat(chunks);
    return parseEdgeInput(raw, origin);
  } finally {
    clearTimeout(timer);
    raw?.fill(0);
    for (const chunk of chunks) chunk.fill(0);
  }
}
async function runCandidateEdge(policy) {
  try {
    const configuration = await readEdgeInput(process.stdin, policy.origin);
    const context = policy.serverName ? createSecureContext({ key: configuration.key, cert: configuration.certificate, minVersion: "TLSv1.2" }) : void 0;
    const server = createServer(
      {
        key: configuration.key,
        cert: configuration.certificate,
        minVersion: "TLSv1.2",
        maxHeaderSize: 32768,
        ...context ? { SNICallback: (name, done) => {
          if (name !== policy.serverName) done(Error("CANDIDATE_EDGE_SNI_INVALID"));
          else done(null, context);
        } } : {}
      },
      (request2, response) => {
        void handle(request2, response).catch(() => {
          if (!response.headersSent && !response.destroyed) {
            response.writeHead(502, { "cache-control": "no-store" });
            response.end();
          } else response.destroy();
        });
      }
    );
    configuration.key = "";
    server.requestTimeout = 8e3;
    server.headersTimeout = 5e3;
    server.timeout = 1e4;
    server.maxHeadersCount = 64;
    server.maxConnections = 16;
    server.maxRequestsPerSocket = 1;
    server.on("connect", (_request, socket) => socket.destroy());
    server.on("upgrade", (_request, socket) => socket.destroy());
    server.on("clientError", (_error, socket) => socket.destroy());
    async function handle(request$1, response) {
      response.setHeader("cache-control", "no-store");
      if (request$1.headers.host !== new URL(configuration.origin).host || policy.serverName && request$1.socket.servername !== policy.serverName) {
        response.writeHead(421);
        response.end();
        return;
      }
      if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(request$1.method ?? "")) {
        response.writeHead(405);
        response.end();
        return;
      }
      let route;
      try {
        route = candidateProxyRoute(request$1.url ?? "", configuration.id);
      } catch {
        response.writeHead(404);
        response.end();
        return;
      }
      if (Number(request$1.headers["content-length"] ?? 0) > 1048576) {
        response.writeHead(413);
        response.end();
        return;
      }
      const body = [];
      let bytes = 0;
      for await (const part of request$1) {
        bytes += part.length;
        if (bytes > 1048576) {
          response.writeHead(413);
          response.end();
          return;
        }
        body.push(Buffer.from(part));
      }
      const headers = policy.headers(request$1.headers, configuration.origin);
      if (bytes) headers["content-length"] = String(bytes);
      const target = route.service === "api" ? "http://api:8787" : "http://identity:8080";
      await new Promise((resolve, reject) => {
        let settled = false;
        const fail = (error) => {
          if (!settled) {
            settled = true;
            reject(error);
          }
        };
        const upstream = request(target + route.path, {
          method: request$1.method,
          headers,
          agent: false,
          maxHeaderSize: 32768,
          signal: AbortSignal.timeout(8e3)
        }, (incoming) => {
          const output = [];
          let size = 0;
          incoming.on("data", (part) => {
            if (settled) return;
            size += part.length;
            if (size > 1048576) {
              fail(Error("CANDIDATE_EDGE_RESPONSE_LIMIT"));
              upstream.destroy();
              incoming.destroy();
            } else output.push(part);
          });
          incoming.once("error", fail);
          incoming.once("end", () => {
            if (settled) return;
            settled = true;
            const outgoing = { ...incoming.headers };
            const connection = String(outgoing.connection ?? "").toLowerCase().split(",").map((name) => name.trim());
            for (const name of [...connection, "connection", "keep-alive", "transfer-encoding", "trailer", "upgrade"]) delete outgoing[name];
            outgoing["cache-control"] = "no-store";
            outgoing["content-length"] = String(size);
            response.writeHead(incoming.statusCode ?? 502, outgoing);
            response.end(Buffer.concat(output));
            resolve();
          });
        });
        upstream.once("error", fail);
        upstream.end(bytes ? Buffer.concat(body) : void 0);
      });
    }
    server.on("error", () => {
      process.stderr.write("CANDIDATE_EDGE_LISTEN_FAILED\n");
      process.exitCode = 1;
    });
    server.listen(8443, "0.0.0.0", () => process.stdout.write("CANDIDATE_EDGE_READY\n"));
    process.once("SIGTERM", () => {
      server.closeAllConnections();
      server.close((error) => {
        process.exitCode = error ? 1 : 0;
      });
    });
  } catch {
    process.stderr.write("CANDIDATE_EDGE_START_FAILED\n");
    process.exitCode = 1;
  }
}
await runCandidateEdge({ origin: remoteCandidateTlsOrigin, headers: remoteCandidateProxyHeaders, serverName: REMOTE_CANDIDATE_SERVER_NAME });
