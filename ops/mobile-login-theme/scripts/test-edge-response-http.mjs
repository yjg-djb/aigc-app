// Actual loopback HTTPS edge -> HTTP upstream. Only network addresses and the
// edge's stdin/process boundary are substituted; supplied edge bytes run intact.
import assert from "node:assert/strict";
import * as http from "node:http";
import * as https from "node:https";
import * as tls from "node:tls";
import * as crypto from "node:crypto";
import { Readable } from "node:stream";
import vm from "node:vm";
import { once } from "node:events";
import { gzipSync } from "node:zlib";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
const png = Buffer.from(input.png, "base64");
const imagePath = "/mobile-candidate/auth/resources/aB9_-cache/login/ido-consumer/img/login-reference.png";
const imageHash = "0d6abd2dedba0fe2af86d1f502ab4fed8c063832fb22dec7e594484a552615d8";
assert.equal(png.length, 1447803);
assert.equal(crypto.createHash("sha256").update(png).digest("hex"), imageHash);
let scenario = "png", upstreamHits = 0, lastUpstreamEncoding;
const upstream = http.createServer(async (request, response) => {
  upstreamHits++;
  lastUpstreamEncoding = request.headers["accept-encoding"];
  for await (const chunk of request) { void chunk; /* consume test request only */ }
  let body = png;
  if (scenario === "oversize") body = Buffer.concat([png, Buffer.from("x")]);
  if (scenario === "tampered") { body = Buffer.from(png); body[100] ^= 1; }
  if (scenario === "ordinary-limit") body = Buffer.alloc(1048576, 97);
  const negotiatedGzip = scenario === "browser-negotiation" && lastUpstreamEncoding !== "identity";
  if (negotiatedGzip) body = gzipSync(body);
  response.writeHead(scenario === "redirect" ? 302 : 200, {
    "content-type": scenario === "wrong-mime" ? "application/json" : "image/png",
    "content-length": body.length,
    ...(scenario === "encoded" || negotiatedGzip ? { "content-encoding": "gzip" } : {}),
  });
  response.end(request.method === "HEAD" ? undefined : body);
});
upstream.listen(0, "127.0.0.1");
await once(upstream, "listening");
const upstreamPort = upstream.address().port;
const checks = [];
const edges = [];

async function startEdge(source) {
  let server, shutdown, readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  const serviceProcess = {
    stdin: Readable.from([Buffer.from(JSON.stringify({ id: "34bcd68236c945dcaa6c181b1d505867",
      origin: "https://staging.fcztcx.com", key: input.tls.keyPem, certificate: input.tls.certificatePem }))]),
    stdout: { write(value) { assert.equal(value, "CANDIDATE_EDGE_READY\n"); readyResolve(); } },
    stderr: { write() { readyReject(Error("TEST_EDGE_START_FAILED")); } },
    once(event, handler) { assert.equal(event, "SIGTERM"); shutdown = handler; },
    exitCode: 0,
  };
  const context = vm.createContext({ Buffer, URL, TextDecoder, AbortSignal, setTimeout, clearTimeout, process: serviceProcess });
  const modules = {
    "node:https": { createServer(...args) {
      server = https.createServer(...args);
      const listen = server.listen.bind(server);
      server.listen = (port, host, callback) => {
        assert.equal(port, 8443); assert.equal(host, "0.0.0.0");
        return listen(0, "127.0.0.1", callback);
      };
      return server;
    } },
    "node:tls": { createSecureContext: tls.createSecureContext },
    "node:http": { request(address, ...args) {
      const url = new URL(address);
      assert.ok(["http://identity:8080", "http://api:8787"].includes(url.origin));
      url.hostname = "127.0.0.1"; url.port = String(upstreamPort);
      return http.request(url, ...args);
    } },
    "node:crypto": { createHash: crypto.createHash },
  };
  const entry = new vm.SourceTextModule(source, { context });
  await entry.link(specifier => {
    const exports = modules[specifier];
    assert.ok(exports, "Unexpected edge module");
    return new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, { context });
  });
  await entry.evaluate();
  await ready;
  const edge = { port: server.address().port, async close() {
    const closed = once(server, "close"); shutdown(); await closed; assert.equal(serviceProcess.exitCode, 0);
  } };
  edges.push(edge);
  return edge;
}

async function get(edge, path, { method = "GET", body, chunked = false, declaredLength } = {}) {
  return new Promise((resolve, reject) => {
    const request = https.request({ hostname: "127.0.0.1", port: edge.port, path, method,
      servername: "staging.fcztcx.com", ca: input.tls.authorityPem, agent: false,
      headers: { host: "staging.fcztcx.com", "accept-encoding": "gzip, br", ...(declaredLength !== undefined ? { "content-length": String(declaredLength) }
        : body && !chunked ? { "content-length": String(body.length) } : {}) },
      signal: AbortSignal.timeout(12000),
    }, response => {
      const output = [];
      response.on("data", chunk => output.push(chunk));
      response.once("error", reject);
      response.once("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(output) }));
    });
    request.once("error", reject);
    if (chunked && body) {
      for (let offset = 0; offset < body.length; offset += 65536) request.write(body.subarray(offset, offset + 65536));
      request.end();
    } else request.end(body);
  });
}

try {
  const original = await startEdge(input.original);
  assert.equal((await get(original, imagePath)).status, 502);
  checks.push("sealed-original-png-502");
  const fixed = await startEdge(input.derived);
  const accepted = await get(fixed, imagePath);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.length, png.length);
  assert.equal(crypto.createHash("sha256").update(accepted.body).digest("hex"), imageHash);
  checks.push("derived-png-200-exact-length-and-sha256");
  scenario = "browser-negotiation";
  assert.equal((await get(fixed, imagePath)).status, 200);
  assert.equal(lastUpstreamEncoding, "identity");
  const head = await get(fixed, imagePath, { method: "HEAD" });
  assert.equal(head.status, 200); assert.equal(head.body.length, 0); assert.equal(head.headers["content-length"], String(png.length));
  assert.equal(lastUpstreamEncoding, "identity");
  checks.push("head-metadata-without-body");
  checks.push("browser-gzip-br-negotiates-identity-only-for-exact-public-image");
  scenario = "png";
  for (const path of [imagePath.replace("login-reference.png", "other.png"), imagePath + "?extra=1",
    imagePath.replace("ido-consumer", "other-theme"), "/mobile-candidate/app-api/api/resources/cache/login/ido-consumer/img/login-reference.png"]) {
    assert.equal((await get(fixed, path)).status, 502);
  }
  checks.push("other-path-query-theme-and-api-retain-one-mib");
  assert.equal((await get(fixed, imagePath, { method: "POST" })).status, 502);
  assert.equal(lastUpstreamEncoding, "gzip, br");
  checks.push("post-response-retains-one-mib");
  for (const bad of ["oversize", "tampered", "wrong-mime", "encoded", "redirect"]) {
    scenario = bad;
    assert.equal((await get(fixed, imagePath)).status, 502, bad);
    checks.push(bad + "-rejected");
  }
  scenario = "oversize";
  assert.equal((await get(fixed, imagePath, { method: "HEAD" })).status, 502);
  checks.push("head-oversize-metadata-rejected");
  scenario = "ordinary-limit";
  const ordinary = await get(fixed, imagePath.replace("login-reference.png", "ordinary.png"));
  assert.equal(ordinary.status, 200); assert.equal(ordinary.body.length, 1048576);
  assert.equal(lastUpstreamEncoding, "gzip, br");
  checks.push("ordinary-one-mib-response-still-accepted");
  for (const chunked of [false, true]) {
    const before = upstreamHits;
    let rejected = false;
    try {
      const response = await get(fixed, imagePath, chunked
        ? { method: "POST", body: Buffer.alloc(1048577, 97), chunked: true }
        : { method: "POST", declaredLength: 1048577 });
      assert.equal(response.status, 413);
      rejected = true;
    } catch (error) {
      // The unchanged async request iterator destroys an oversized chunked
      // request on return; Node may close it before the 413 body is flushed.
      if (!chunked || error.code !== "ECONNRESET") throw error;
      rejected = true;
    }
    assert.equal(rejected, true);
    assert.equal(upstreamHits, before);
    checks.push(chunked ? "chunked-request-over-one-mib-rejected" : "declared-request-over-one-mib-rejected");
  }
  process.stdout.write(JSON.stringify({ status: "edge-response-http-integration-passed", checks, realTLS: true,
    realLoopbackHttpUpstream: true, remoteServerAccessed: false, realCredentialsRead: false }) + "\n");
} catch (error) {
  process.stderr.write(JSON.stringify({ status: "edge-response-test-failed", completedChecks: checks,
    code: error.code ?? error.name }) + "\n");
  throw error;
} finally {
  for (const edge of edges) await edge.close();
  upstream.closeAllConnections();
  await new Promise(resolve => upstream.close(resolve));
}
